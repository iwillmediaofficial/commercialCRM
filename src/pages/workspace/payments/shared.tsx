import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { supabase, type Tables } from "../../../lib/supabase";
import type { Database } from "../../../lib/database.types";
import { useWorkspace } from "../../../lib/workspace";
import { date, inr, MODE_LABEL, MODES, type PaymentMode } from "../../../lib/format";
import { Alert, Button, Field, Input, Modal, Select, Spinner, Textarea } from "../../../components/ui";

type InvoiceRow = Database["public"]["Views"]["invoices_with_status"]["Row"];
type ClientLite = { id: string; company_name: string; phone?: string | null; address?: string | null; gstin?: string | null };
export type Balance = Database["public"]["Views"]["client_balances"]["Row"];
export type Receipt = Tables<"receipts">;
export type LedgerRow = Database["public"]["Functions"]["client_ledger"]["Returns"][number];

export const BANK_MODES: PaymentMode[] = ["bank_transfer", "upi", "cheque", "card"];
const round2 = (n: number) => Math.round(n * 100) / 100;

export function todayIst() {
  return new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
}

export function useClientBalance(clientId: string | null | undefined, version = 0) {
  const [bal, setBal] = useState<Balance | null>(null);
  useEffect(() => {
    if (!clientId) return setBal(null);
    let off = false;
    supabase
      .from("client_balances")
      .select("*")
      .eq("client_id", clientId)
      .maybeSingle()
      .then(({ data }) => !off && setBal(data));
    return () => {
      off = true;
    };
  }, [clientId, version]);
  return bal;
}

// Open invoices of a client, oldest due first.
async function openInvoices(workspaceId: string, clientId: string) {
  const { data } = await supabase
    .from("invoices_with_status")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("client_id", clientId)
    .eq("status", "pending")
    .neq("doc_kind", "credit_note")
    .gt("balance_due", 0)
    .order("due_date")
    .order("issue_date");
  return data ?? [];
}

// ---------------------------------------------------------------------------
// Receive money: one receipt split across invoices; anything left is advance.
// ---------------------------------------------------------------------------
export function ReceiptModal({
  clients,
  clientId,
  invoiceId,
  onClose,
  onSaved,
}: {
  clients: ClientLite[];
  clientId?: string | null;
  invoiceId?: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { workspace } = useWorkspace();
  const [client, setClient] = useState(clientId ?? "");
  const [form, setForm] = useState({ amount: "", received_on: todayIst(), method: "upi" as PaymentMode, reference_no: "", notes: "" });
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const bal = useClientBalance(client);

  useEffect(() => {
    if (!client) return setInvoices([]);
    setLoading(true);
    openInvoices(workspace.id, client).then((rows) => {
      setInvoices(rows);
      setLoading(false);
      if (invoiceId) {
        const inv = rows.find((r) => r.id === invoiceId);
        if (inv) {
          setAlloc({ [inv.id!]: String(inv.balance_due) });
          setForm((f) => ({ ...f, amount: f.amount || String(inv.balance_due) }));
        }
      } else setAlloc({});
    });
  }, [client, invoiceId, workspace.id]);

  const amount = Number(form.amount) || 0;
  const used = round2(Object.values(alloc).reduce((s, v) => s + (Number(v) || 0), 0));
  const left = round2(amount - used);
  const openingDue = Number(bal?.opening_due ?? 0);

  function autoFill() {
    let rest = amount;
    const next: Record<string, string> = {};
    for (const i of invoices) {
      if (rest <= 0) break;
      const take = round2(Math.min(rest, Number(i.balance_due)));
      next[i.id!] = String(take);
      rest = round2(rest - take);
    }
    setAlloc(next);
  }

  async function submit() {
    setError("");
    if (!client) return setError("Pick the client.");
    if (!(amount > 0)) return setError("Enter the amount received.");
    if (left < 0) return setError(`You have split ${inr(used)}, more than the ${inr(amount)} received.`);
    for (const i of invoices) {
      if ((Number(alloc[i.id!]) || 0) > Number(i.balance_due)) return setError(`${i.invoice_number}: more than its balance (${inr(i.balance_due)}).`);
    }
    setBusy(true);
    const { error } = await supabase.rpc("record_receipt", {
      p_workspace_id: workspace.id,
      p_receipt: { client_id: client, ...form, amount },
      p_allocations: Object.entries(alloc)
        .filter(([, v]) => Number(v) > 0)
        .map(([invoice_id, v]) => ({ invoice_id, amount: Number(v) })),
    });
    setBusy(false);
    if (error) return setError(error.message);
    onSaved();
  }

  return (
    <Modal wide title="Receive payment" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {error && <Alert>{error}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Client">
            <Select value={client} onChange={(e) => setClient(e.target.value)} disabled={!!clientId} required>
              <option value="">Pick a client</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>{c.company_name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Amount received (₹)">
            <Input type="number" min="0.01" step="0.01" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </Field>
          <Field label="Received on">
            <Input type="date" required value={form.received_on} onChange={(e) => setForm({ ...form, received_on: e.target.value })} />
          </Field>
          <Field label="Payment method">
            <Select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as PaymentMode })}>
              {MODES.map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </Select>
          </Field>
          <Field label="UTR / cheque / reference no.">
            <Input value={form.reference_no} onChange={(e) => setForm({ ...form, reference_no: e.target.value })} />
          </Field>
          <Field label="Notes">
            <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
        </div>

        {client && (
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-sm font-medium">Use it on these invoices</span>
              {invoices.length > 0 && amount > 0 && (
                <button type="button" className="text-xs text-brand-700 hover:underline" onClick={autoFill}>
                  Fill oldest first
                </button>
              )}
            </div>
            {loading ? (
              <Spinner />
            ) : invoices.length ? (
              <div className="divide-y divide-slate-100 rounded-md ring-1 ring-slate-200">
                {invoices.map((i) => (
                  <div key={i.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                    <div className="min-w-0 flex-1">
                      <span className="font-medium">{i.invoice_number}</span>
                      <span className="text-slate-500"> · due {date(i.due_date)} · balance {inr(i.balance_due)}</span>
                      {i.display_status === "overdue" && <span className="ml-1 text-xs text-red-600">overdue</span>}
                    </div>
                    <Input
                      className="w-32 text-right"
                      type="number"
                      min="0"
                      step="0.01"
                      max={Number(i.balance_due)}
                      placeholder="0"
                      value={alloc[i.id!] ?? ""}
                      onChange={(e) => setAlloc({ ...alloc, [i.id!]: e.target.value })}
                      aria-label={`Amount for ${i.invoice_number}`}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500">No unpaid invoices. The whole amount will be kept as advance.</p>
            )}
            <p className={`mt-2 text-sm ${left < 0 ? "text-red-600" : "text-slate-600"}`}>
              Used on invoices {inr(used)} · Left {inr(left)}
              {left > 0 &&
                (openingDue > 0
                  ? ` (first settles the opening balance of ${inr(openingDue)}, the rest stays as advance)`
                  : " stays as advance for the next invoice or a refund")}
            </p>
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>Save receipt</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Use advance on an invoice
// ---------------------------------------------------------------------------
export function AdvanceModal({ invoice, advance, onClose, onSaved }: { invoice: InvoiceRow; advance: number; onClose: () => void; onSaved: () => void }) {
  const max = round2(Math.min(advance, Number(invoice.balance_due)));
  const [amount, setAmount] = useState(String(max));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    setError("");
    const a = Number(amount);
    if (!(a > 0) || a > max) return setError(`Enter up to ${inr(max)}.`);
    setBusy(true);
    const { error } = await supabase.rpc("apply_advance", { p_invoice: invoice.id!, p_amount: a });
    setBusy(false);
    if (error) return setError(error.message);
    onSaved();
  }
  return (
    <Modal title={`Use advance · ${invoice.invoice_number}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {error && <Alert>{error}</Alert>}
        <p className="text-sm text-slate-600">
          Advance available {inr(advance)} · Invoice balance {inr(invoice.balance_due)}
        </p>
        <Field label="Amount to use (₹)">
          <Input type="number" min="0.01" step="0.01" max={max} required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>Use advance</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Refund money we hold for a client
// ---------------------------------------------------------------------------
export function RefundModal({ clients, clientId, onClose, onSaved }: { clients: ClientLite[]; clientId?: string | null; onClose: () => void; onSaved: () => void }) {
  const { workspace } = useWorkspace();
  const [client, setClient] = useState(clientId ?? "");
  const bal = useClientBalance(client);
  const max = round2(Math.max(0, -Number(bal?.balance ?? 0), Number(bal?.advance ?? 0)));
  const [form, setForm] = useState({ amount: "", received_on: todayIst(), method: "upi" as PaymentMode, reference_no: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    setError("");
    const a = Number(form.amount);
    if (!client) return setError("Pick the client.");
    if (!(a > 0) || a > max) return setError(`You can refund up to ${inr(max)} to this client.`);
    setBusy(true);
    const { error } = await supabase.rpc("record_refund", { p_workspace_id: workspace.id, p_refund: { client_id: client, ...form, amount: a } });
    setBusy(false);
    if (error) return setError(error.message);
    onSaved();
  }
  return (
    <Modal title="Refund to client" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {error && <Alert>{error}</Alert>}
        <Field label="Client">
          <Select value={client} onChange={(e) => setClient(e.target.value)} disabled={!!clientId} required>
            <option value="">Pick a client</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>{c.company_name}</option>
            ))}
          </Select>
        </Field>
        {client && <p className="text-sm text-slate-600">You hold {inr(max)} for this client.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Amount (₹)">
            <Input type="number" min="0.01" step="0.01" max={max || undefined} required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </Field>
          <Field label="Paid on">
            <Input type="date" required value={form.received_on} onChange={(e) => setForm({ ...form, received_on: e.target.value })} />
          </Field>
          <Field label="Paid by">
            <Select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as PaymentMode })}>
              {MODES.map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </Select>
          </Field>
          <Field label="Reference no.">
            <Input value={form.reference_no} onChange={(e) => setForm({ ...form, reference_no: e.target.value })} />
          </Field>
        </div>
        <Field label="Reason">
          <Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy || !max}>Save refund</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Customer statement (ledger)
// ---------------------------------------------------------------------------
const ENTRY_LABEL: Record<string, string> = {
  opening: "Opening balance",
  tax_invoice: "Invoice",
  bill_of_supply: "Bill of supply",
  debit_note: "Debit note",
  credit_note: "Credit note",
  receipt: "Receipt",
  payment: "Payment",
  refund: "Refund",
};

function fyStart(iso: string) {
  const [y, m] = iso.split("-").map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
}

export function statementRows(rows: LedgerRow[], from: string, to: string) {
  let brought = 0;
  const shown: (LedgerRow & { running: number })[] = [];
  let run = 0;
  for (const r of rows) {
    const d = r.entry_date ?? "0000-01-01";
    const net = Number(r.debit) - Number(r.credit);
    if (d < from) {
      brought = round2(brought + net);
      continue;
    }
    if (d > to) continue;
    if (!shown.length) run = brought;
    run = round2(run + net);
    shown.push({ ...r, running: run });
  }
  const debit = round2(shown.reduce((s, r) => s + Number(r.debit), 0));
  const credit = round2(shown.reduce((s, r) => s + Number(r.credit), 0));
  return { brought, shown, debit, credit, closing: round2(brought + debit - credit) };
}

export function balanceText(n: number) {
  if (Math.abs(n) < 0.005) return "Nil";
  return n > 0 ? `${inr(n)} due` : `${inr(-n)} advance`;
}

export function StatementModal({
  client,
  settings,
  onClose,
}: {
  client: ClientLite;
  settings: { company_name?: string | null; legal_name?: string | null; address?: string | null; phone?: string | null; gstin?: string | null } | null;
  onClose: () => void;
}) {
  const today = todayIst();
  const [range, setRange] = useState({ from: fyStart(today), to: today });
  const [rows, setRows] = useState<LedgerRow[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    supabase.rpc("client_ledger", { p_client: client.id }).then(({ data, error }) => {
      if (error) setError(error.message);
      setRows(data ?? []);
    });
  }, [client.id]);
  const st = useMemo(() => statementRows(rows ?? [], range.from, range.to), [rows, range]);
  const company = settings?.legal_name || settings?.company_name || "";

  const share = () => {
    const lines = [
      `Statement of account: ${client.company_name}`,
      `${date(range.from)} to ${date(range.to)}`,
      `Opening: ${balanceText(st.brought)}`,
      `Billed: ${inr(st.debit)}`,
      `Received / credited: ${inr(st.credit)}`,
      `Closing: ${balanceText(st.closing)}`,
      company && `\n${company}`,
    ].filter(Boolean);
    const phone = (client.phone ?? "").replace(/\D/g, "");
    const to = phone.length === 10 ? `91${phone}` : phone;
    window.open(`https://wa.me/${to}?text=${encodeURIComponent(lines.join("\n"))}`, "_blank", "noopener");
  };

  const doc = (
    <div className="quote-doc space-y-3 bg-white text-sm text-slate-800">
      <div className="flex justify-between gap-4 border-b border-slate-200 pb-2">
        <div>
          <div className="text-base font-semibold">{company}</div>
          <div className="whitespace-pre-line text-xs text-slate-500">{settings?.address}</div>
          {settings?.gstin && <div className="text-xs text-slate-500">GSTIN {settings.gstin}</div>}
        </div>
        <div className="text-right">
          <div className="text-base font-semibold">STATEMENT OF ACCOUNT</div>
          <div className="text-xs text-slate-500">{date(range.from)} to {date(range.to)}</div>
        </div>
      </div>
      <div>
        <div className="text-xs text-slate-500">TO</div>
        <div className="font-medium">{client.company_name}</div>
        {client.gstin && <div className="text-xs text-slate-500">GSTIN {client.gstin}</div>}
      </div>
      <table className="w-full text-xs">
        <thead className="border-y border-slate-200 text-left text-slate-500">
          <tr>
            <th className="py-1">Date</th>
            <th className="py-1">Entry</th>
            <th className="py-1">Details</th>
            <th className="py-1 text-right">Debit</th>
            <th className="py-1 text-right">Credit</th>
            <th className="py-1 text-right">Balance</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          <tr>
            <td className="py-1">{date(range.from)}</td>
            <td className="py-1" colSpan={4}>Balance brought forward</td>
            <td className="py-1 text-right">{balanceText(st.brought)}</td>
          </tr>
          {st.shown.map((r, i) => (
            <tr key={i}>
              <td className="py-1">{r.entry_date ? date(r.entry_date) : ""}</td>
              <td className="py-1">{ENTRY_LABEL[r.entry_type] ?? r.entry_type} {r.number}</td>
              <td className="py-1 text-slate-500">{r.details}</td>
              <td className="py-1 text-right">{Number(r.debit) ? inr(r.debit) : ""}</td>
              <td className="py-1 text-right">{Number(r.credit) ? inr(r.credit) : ""}</td>
              <td className="py-1 text-right">{balanceText(r.running)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-slate-300 font-medium">
          <tr>
            <td className="py-1" colSpan={3}>Total</td>
            <td className="py-1 text-right">{inr(st.debit)}</td>
            <td className="py-1 text-right">{inr(st.credit)}</td>
            <td className="py-1 text-right">{balanceText(st.closing)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );

  return (
    <Modal wide title={`Statement · ${client.company_name}`} onClose={onClose}>
      <div className="space-y-3">
        {error && <Alert>{error}</Alert>}
        <div className="flex flex-wrap items-end gap-2">
          <Field label="From">
            <Input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
          </Field>
          <Field label="To">
            <Input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          </Field>
          <div className="ml-auto flex gap-2 pb-1">
            <Button variant="secondary" onClick={share}>WhatsApp</Button>
            <Button onClick={() => window.print()}>Print / PDF</Button>
          </div>
        </div>
        {rows === null ? <Spinner /> : <div className="overflow-x-auto rounded-md p-3 ring-1 ring-slate-200">{doc}</div>}
      </div>
      {createPortal(<div id="quote-print-root">{doc}</div>, document.body)}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Reminders: which open invoices need a WhatsApp reminder today.
// ---------------------------------------------------------------------------
export type ReminderSettings = { reminder_before_days: number | null; reminder_on_due: boolean; reminder_after_days: number[]; reminder_message: string | null };

export function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400e3);
}

// The most recent reminder date that has come (or null if none yet).
export function reminderStage(due: string, today: string, s: ReminderSettings) {
  const offsets = [
    ...(s.reminder_before_days ? [-s.reminder_before_days] : []),
    ...(s.reminder_on_due ? [0] : []),
    ...s.reminder_after_days.filter((n) => n > 0),
  ].sort((a, b) => a - b);
  const late = daysBetween(due, today);
  const passed = offsets.filter((o) => o <= late);
  if (!passed.length) return null;
  const o = passed[passed.length - 1];
  const d = new Date(Date.parse(due) + o * 86400e3).toISOString().slice(0, 10);
  return { offset: o, date: d, label: o < 0 ? `${-o}-day before-due reminder` : o === 0 ? "due-date reminder" : `${o}-day overdue reminder` };
}

export const DEFAULT_REMINDER =
  "Dear {client}, this is a reminder that invoice {invoice} for {amount} is {when}. Please pay at the earliest.{upi}\nThank you, {company}";

export function reminderText(
  tpl: string | null,
  v: { client: string; invoice: string; amount: string; due: string; when: string; company: string; upi?: string | null },
) {
  return (tpl || DEFAULT_REMINDER)
    .replaceAll("{client}", v.client)
    .replaceAll("{invoice}", v.invoice)
    .replaceAll("{amount}", v.amount)
    .replaceAll("{due}", v.due)
    .replaceAll("{when}", v.when)
    .replaceAll("{company}", v.company)
    .replaceAll("{upi}", v.upi ? `\nPay by UPI: ${v.upi}` : "");
}

export function waLink(phone: string | null | undefined, text: string) {
  const p = (phone ?? "").replace(/\D/g, "");
  const to = p.length === 10 ? `91${p}` : p;
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
}

export function useReload() {
  const [v, setV] = useState(0);
  return [v, useCallback(() => setV((x) => x + 1), [])] as const;
}

export { MODE_LABEL };
