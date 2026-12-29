import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { supabase } from "../../../lib/supabase";
import type { Database } from "../../../lib/database.types";
import { useWorkspace } from "../../../lib/workspace";
import { useBranches } from "../../../lib/branches";
import { date, inr, MODE_LABEL, MODES, type PaymentMode } from "../../../lib/format";
import { Alert, Button, Card, Empty, Input, Select, Spinner } from "../../../components/ui";
import { InvoicingGate, useBillingBasics, type Client } from "../invoices/shared";
import {
  BANK_MODES,
  balanceText,
  daysBetween,
  ReceiptModal,
  RefundModal,
  reminderStage,
  reminderText,
  StatementModal,
  todayIst,
  waLink,
  useReload,
  type Balance,
  type Receipt,
  type ReminderSettings,
} from "./shared";

type Tab = "receipts" | "balances" | "reminders" | "cash";
type InvoiceRow = Database["public"]["Views"]["invoices_with_status"]["Row"] & { last_reminded_at?: string | null; reminder_count?: number };
type CashRow = Database["public"]["Functions"]["cash_book"]["Returns"][number];

function csv(name: string, head: string[], rows: (string | number | null | undefined)[][]) {
  const esc = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const blob = new Blob([[head, ...rows].map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
}

function monthStartIst() {
  return todayIst().slice(0, 8) + "01";
}

export default function Payments() {
  return (
    <InvoicingGate>
      <PaymentsInner />
    </InvoicingGate>
  );
}

function PaymentsInner() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) || "receipts";
  const { settings, clients, loaded } = useBillingBasics();
  const tabs: [Tab, string][] = [
    ["receipts", "Receipts"],
    ["balances", "Customer balances"],
    ["reminders", "Reminders"],
    ["cash", "Cash & bank"],
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1 rounded-lg bg-white p-1 ring-1 ring-slate-200">
        {tabs.map(([t, l]) => (
          <button
            key={t}
            className={`rounded-md px-3 py-1.5 text-sm ${tab === t ? "bg-brand-700 text-white" : "text-slate-600 hover:bg-slate-100"}`}
            onClick={() => setParams({ tab: t })}
          >
            {l}
          </button>
        ))}
      </div>
      {!loaded ? (
        <Spinner />
      ) : tab === "receipts" ? (
        <ReceiptsTab clients={clients} />
      ) : tab === "balances" ? (
        <BalancesTab clients={clients} settings={settings} />
      ) : tab === "reminders" ? (
        <RemindersTab clients={clients} settings={settings} />
      ) : (
        <CashTab />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
function ReceiptsTab({ clients }: { clients: Client[] }) {
  const { workspace, canWrite } = useWorkspace();
  const [version, reload] = useReload();
  const [range, setRange] = useState({ from: monthStartIst(), to: todayIst() });
  const [filter, setFilter] = useState({ client: "", method: "", kind: "" });
  const [rows, setRows] = useState<Receipt[] | null>(null);
  const [used, setUsed] = useState<Record<string, number>>({});
  const [legacy, setLegacy] = useState<{ id: string; invoice_id: string; amount: number; paid_on: string; method: PaymentMode; reference_no: string | null; client_id: string | null; invoice_number: string | null }[]>([]);
  const [modal, setModal] = useState<"" | "receive" | "refund">("");
  const [confirmDel, setConfirmDel] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase
        .from("receipts")
        .select("*")
        .eq("workspace_id", workspace.id)
        .gte("received_on", range.from)
        .lte("received_on", range.to)
        .order("received_on", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) setError(error.message);
      setRows(data ?? []);
      const ids = (data ?? []).map((r) => r.id);
      if (ids.length) {
        const { data: al } = await supabase.from("invoice_payments").select("receipt_id, amount").in("receipt_id", ids);
        const m: Record<string, number> = {};
        for (const a of al ?? []) m[a.receipt_id!] = (m[a.receipt_id!] ?? 0) + Number(a.amount);
        setUsed(m);
      } else setUsed({});
      // Payments recorded before receipts existed.
      const { data: lp } = await supabase
        .from("invoice_payments")
        .select("id, invoice_id, amount, paid_on, method, reference_no, invoices(client_id, invoice_number)")
        .eq("workspace_id", workspace.id)
        .is("receipt_id", null)
        .gte("paid_on", range.from)
        .lte("paid_on", range.to);
      setLegacy(
        (lp ?? []).map((p) => {
          const inv = p.invoices as unknown as { client_id: string; invoice_number: string } | null;
          return { ...p, client_id: inv?.client_id ?? null, invoice_number: inv?.invoice_number ?? null };
        }),
      );
    })();
  }, [workspace.id, range, version]);

  const name = (id: string | null) => clients.find((c) => c.id === id)?.company_name ?? "";
  const list = useMemo(() => {
    const all = [
      ...(rows ?? []).map((r) => ({
        id: r.id,
        kind: r.kind,
        number: r.number,
        date: r.received_on,
        client_id: r.client_id,
        method: r.method,
        ref: r.reference_no,
        amount: Number(r.amount),
        used: used[r.id] ?? 0,
        notes: r.notes,
        legacy: false,
      })),
      ...legacy.map((p) => ({
        id: p.id,
        kind: "receipt",
        number: null as string | null,
        date: p.paid_on,
        client_id: p.client_id,
        method: p.method,
        ref: p.reference_no,
        amount: Number(p.amount),
        used: Number(p.amount),
        notes: p.invoice_number ? `For ${p.invoice_number}` : null,
        legacy: true,
      })),
    ].filter(
      (r) =>
        (!filter.client || r.client_id === filter.client) &&
        (!filter.method || r.method === filter.method) &&
        (!filter.kind || r.kind === filter.kind),
    );
    return all.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }, [rows, legacy, used, filter]);

  const received = list.filter((r) => r.kind === "receipt").reduce((s, r) => s + r.amount, 0);
  const refunded = list.filter((r) => r.kind === "refund").reduce((s, r) => s + r.amount, 0);

  async function remove(id: string) {
    setError("");
    const { error } = await supabase.from("receipts").delete().eq("workspace_id", workspace.id).eq("id", id);
    setConfirmDel("");
    if (error) return setError(error.message);
    reload();
  }

  return (
    <Card
      title="Receipts and refunds"
      actions={
        canWrite && (
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setModal("refund")}>Refund</Button>
            <Button onClick={() => setModal("receive")}>Receive payment</Button>
          </div>
        )
      }
    >
      {error && <Alert>{error}</Alert>}
      <div className="mb-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} aria-label="From" />
        <Input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} aria-label="To" />
        <Select value={filter.client} onChange={(e) => setFilter({ ...filter, client: e.target.value })} aria-label="Client">
          <option value="">All clients</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>{c.company_name}</option>
          ))}
        </Select>
        <Select value={filter.method} onChange={(e) => setFilter({ ...filter, method: e.target.value })} aria-label="Method">
          <option value="">All methods</option>
          {MODES.map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </Select>
        <Select value={filter.kind} onChange={(e) => setFilter({ ...filter, kind: e.target.value })} aria-label="Type">
          <option value="">Receipts and refunds</option>
          <option value="receipt">Receipts</option>
          <option value="refund">Refunds</option>
        </Select>
        <Button
          variant="secondary"
          onClick={() =>
            csv(
              `receipts-${range.from}-${range.to}.csv`,
              ["Type", "Number", "Date", "Client", "Method", "Reference", "Amount", "Used on invoices", "Advance left", "Notes"],
              list.map((r) => [r.kind, r.number, r.date, name(r.client_id), MODE_LABEL[r.method], r.ref, r.amount, r.kind === "receipt" ? r.used : "", r.kind === "receipt" ? r.amount - r.used : "", r.notes]),
            )
          }
        >
          Export CSV
        </Button>
      </div>
      <p className="mb-2 text-sm text-slate-600">
        Received {inr(received)} · Refunded {inr(refunded)} · Net {inr(received - refunded)}
      </p>
      {rows === null ? (
        <Spinner />
      ) : list.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-2 pr-2">Number</th>
                <th className="py-2 pr-2">Date</th>
                <th className="py-2 pr-2">Client</th>
                <th className="py-2 pr-2">Method</th>
                <th className="py-2 pr-2 text-right">Amount</th>
                <th className="py-2 pr-2 text-right">Advance left</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 pr-2">
                    <span className="font-medium">{r.number ?? "Payment"}</span>
                    {r.kind === "refund" && <span className="ml-1 text-xs text-amber-700">Refund</span>}
                    {r.notes && <div className="text-xs text-slate-500">{r.notes}</div>}
                  </td>
                  <td className="py-2 pr-2">{date(r.date)}</td>
                  <td className="py-2 pr-2">{name(r.client_id)}</td>
                  <td className="py-2 pr-2">
                    {MODE_LABEL[r.method]}
                    {r.ref && <div className="text-xs text-slate-500">{r.ref}</div>}
                  </td>
                  <td className="py-2 pr-2 text-right">{r.kind === "refund" ? `− ${inr(r.amount)}` : inr(r.amount)}</td>
                  <td className="py-2 pr-2 text-right">{r.kind === "receipt" && r.amount - r.used > 0 ? inr(r.amount - r.used) : ""}</td>
                  <td className="py-2 text-right">
                    {canWrite && !r.legacy &&
                      (confirmDel === r.id ? (
                        <span className="flex justify-end gap-1">
                          <Button variant="danger" onClick={() => remove(r.id)}>Yes, delete</Button>
                          <Button variant="secondary" onClick={() => setConfirmDel("")}>No</Button>
                        </span>
                      ) : (
                        <button className="text-xs text-red-600 hover:underline" onClick={() => setConfirmDel(r.id)}>
                          Delete
                        </button>
                      ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-slate-500">Deleting a receipt also takes it off the invoices it paid.</p>
        </div>
      ) : (
        <Empty>No receipts in these dates.</Empty>
      )}
      {modal === "receive" && (
        <ReceiptModal
          clients={clients}
          onClose={() => setModal("")}
          onSaved={() => {
            setModal("");
            reload();
          }}
        />
      )}
      {modal === "refund" && (
        <RefundModal
          clients={clients}
          onClose={() => setModal("")}
          onSaved={() => {
            setModal("");
            reload();
          }}
        />
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
function BalancesTab({ clients, settings }: { clients: Client[]; settings: ReturnType<typeof useBillingBasics>["settings"] }) {
  const { workspace } = useWorkspace();
  const [rows, setRows] = useState<Balance[] | null>(null);
  const [show, setShow] = useState<"due" | "advance" | "all">("due");
  const [q, setQ] = useState("");
  const [statement, setStatement] = useState<Client | null>(null);
  useEffect(() => {
    supabase
      .from("client_balances")
      .select("*")
      .eq("workspace_id", workspace.id)
      .order("company_name")
      .then(({ data }) => setRows(data ?? []));
  }, [workspace.id]);
  const list = (rows ?? []).filter(
    (r) =>
      (show === "all" || (show === "due" ? Number(r.balance) > 0.004 : Number(r.balance) < -0.004 || Number(r.advance) > 0)) &&
      (!q || (r.company_name ?? "").toLowerCase().includes(q.toLowerCase())),
  );
  const due = (rows ?? []).reduce((s, r) => s + Math.max(0, Number(r.balance)), 0);
  const adv = (rows ?? []).reduce((s, r) => s + Math.max(0, -Number(r.balance)), 0);
  return (
    <Card
      title="Customer balances"
      actions={
        <Button
          variant="secondary"
          onClick={() =>
            csv(
              "customer-balances.csv",
              ["Client", "Opening", "Billed", "Credit notes", "Received", "Refunded", "Balance", "Advance", "Credit limit", "Credit days"],
              list.map((r) => [r.company_name, r.opening_balance, r.billed, r.credited, r.received, r.refunded, r.balance, r.advance, r.credit_limit, r.credit_days]),
            )
          }
        >
          Export CSV
        </Button>
      }
    >
      <p className="mb-3 text-sm text-slate-600">
        Clients owe {inr(due)} · You hold {inr(adv)} in advance
      </p>
      <div className="mb-3 flex flex-wrap gap-2">
        <Select value={show} onChange={(e) => setShow(e.target.value as typeof show)} aria-label="Show" className="w-auto">
          <option value="due">Owe money</option>
          <option value="advance">Have advance</option>
          <option value="all">All clients</option>
        </Select>
        <Input placeholder="Search client" value={q} onChange={(e) => setQ(e.target.value)} className="w-56" />
      </div>
      {rows === null ? (
        <Spinner />
      ) : list.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-2 pr-2">Client</th>
                <th className="py-2 pr-2 text-right">Billed</th>
                <th className="py-2 pr-2 text-right">Received</th>
                <th className="py-2 pr-2 text-right">Balance</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((r) => {
                const over = r.credit_limit != null && Number(r.balance) > Number(r.credit_limit);
                return (
                  <tr key={r.client_id}>
                    <td className="py-2 pr-2">
                      {r.company_name}
                      {over && <div className="text-xs text-red-600">Over credit limit of {inr(r.credit_limit)}</div>}
                    </td>
                    <td className="py-2 pr-2 text-right">{inr(Number(r.billed) + Number(r.opening_balance) - Number(r.credited))}</td>
                    <td className="py-2 pr-2 text-right">{inr(Number(r.received) - Number(r.refunded))}</td>
                    <td className={`py-2 pr-2 text-right font-medium ${Number(r.balance) > 0 ? "text-red-700" : "text-emerald-700"}`}>
                      {balanceText(Number(r.balance))}
                    </td>
                    <td className="py-2 text-right">
                      <button
                        className="text-xs text-brand-700 hover:underline"
                        onClick={() => setStatement(clients.find((c) => c.id === r.client_id) ?? null)}
                      >
                        Statement
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>Nothing to show.</Empty>
      )}
      {statement && <StatementModal client={statement} settings={settings} onClose={() => setStatement(null)} />}
    </Card>
  );
}

// ---------------------------------------------------------------------------
function RemindersTab({ clients, settings }: { clients: Client[]; settings: ReturnType<typeof useBillingBasics>["settings"] }) {
  const { workspace, canWrite } = useWorkspace();
  const [version, reload] = useReload();
  const [rows, setRows] = useState<InvoiceRow[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState("");
  const today = todayIst();
  useEffect(() => {
    (async () => {
      const { data, error } = await supabase
        .from("invoices_with_status")
        .select("*")
        .eq("workspace_id", workspace.id)
        .eq("status", "pending")
        .neq("doc_kind", "credit_note")
        .gt("balance_due", 0)
        .order("due_date");
      if (error) setError(error.message);
      const ids = (data ?? []).map((d) => d.id!);
      const { data: rem } = ids.length
        ? await supabase.from("invoices").select("id, last_reminded_at, reminder_count").in("id", ids)
        : { data: [] as { id: string; last_reminded_at: string | null; reminder_count: number }[] };
      const m = new Map((rem ?? []).map((r) => [r.id, r]));
      setRows((data ?? []).map((d) => ({ ...d, ...m.get(d.id!) })));
    })();
  }, [workspace.id, version]);

  const rs: ReminderSettings = {
    reminder_before_days: settings?.reminder_before_days ?? 3,
    reminder_on_due: settings?.reminder_on_due ?? true,
    reminder_after_days: settings?.reminder_after_days ?? [3, 7, 15],
    reminder_message: settings?.reminder_message ?? null,
  };
  const company = settings?.legal_name || settings?.company_name || "";
  const list = (rows ?? [])
    .map((r) => {
      const stage = reminderStage(r.due_date!, today, rs);
      const lastDay = r.last_reminded_at ? new Date(Date.parse(r.last_reminded_at) + 5.5 * 3600e3).toISOString().slice(0, 10) : null;
      const needed = !!stage && (!lastDay || lastDay < stage.date);
      return { r, stage, needed, lastDay };
    })
    .filter((x) => showAll || x.needed);

  async function send(r: InvoiceRow, when: string) {
    setError("");
    const c = clients.find((x) => x.id === r.client_id);
    const late = daysBetween(r.due_date!, today);
    const text = reminderText(rs.reminder_message, {
      client: c?.contact_person || c?.company_name || "",
      invoice: r.invoice_number ?? "",
      amount: inr(r.balance_due),
      due: date(r.due_date),
      when: late < 0 ? `due on ${date(r.due_date)}` : late === 0 ? "due today" : `overdue since ${date(r.due_date)}`,
      company,
      upi: settings?.upi_id,
    });
    void when;
    window.open(waLink(c?.phone, text), "_blank", "noopener");
    const { error } = await supabase.rpc("mark_invoice_reminded", { p_invoice: r.id! });
    if (error) return setError(error.message);
    reload();
  }

  return (
    <Card title="Payment reminders">
      {error && <Alert>{error}</Alert>}
      <p className="mb-3 text-sm text-slate-600">
        Reminders go {rs.reminder_before_days ? `${rs.reminder_before_days} days before the due date, ` : ""}
        {rs.reminder_on_due ? "on the due date, " : ""}
        {rs.reminder_after_days.length ? `and ${rs.reminder_after_days.join(", ")} days after it` : ""}. Change this in Settings. Tap WhatsApp to open the message
        ready to send; it is then marked as reminded.
      </p>
      <label className="mb-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show all unpaid invoices
      </label>
      {rows === null ? (
        <Spinner />
      ) : list.length ? (
        <ul className="divide-y divide-slate-100 text-sm">
          {list.map(({ r, stage, needed, lastDay }) => {
            const c = clients.find((x) => x.id === r.client_id);
            return (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <span className="font-medium">{r.invoice_number}</span> · {c?.company_name}
                  <div className="text-xs text-slate-500">
                    {inr(r.balance_due)} · due {date(r.due_date)}
                    {daysBetween(r.due_date!, today) > 0 && ` (${daysBetween(r.due_date!, today)} days late)`}
                    {stage && ` · ${stage.label}`}
                    {lastDay && ` · last reminded ${date(lastDay)} (${r.reminder_count}×)`}
                    {!c?.phone && <span className="text-red-600"> · no phone number</span>}
                  </div>
                </div>
                {canWrite && (
                  <Button variant={needed ? "primary" : "secondary"} onClick={() => send(r, stage?.label ?? "")}>
                    WhatsApp
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty>No reminders due today.</Empty>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
function CashTab() {
  const { workspace } = useWorkspace();
  const { branches } = useBranches(workspace.id);
  const [range, setRange] = useState({ from: todayIst(), to: todayIst() });
  const [branch, setBranch] = useState("");
  const [rows, setRows] = useState<CashRow[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    supabase
      .rpc("cash_book", { p_workspace_id: workspace.id, p_from: range.from, p_to: range.to, p_branch: branch || null })
      .then(({ data, error }) => {
        if (error) setError(error.message);
        setRows(data ?? []);
      });
  }, [workspace.id, range, branch]);
  const sum = (list: CashRow[], k: keyof CashRow) => list.reduce((s, r) => s + Number(r[k]), 0);
  const cash = (rows ?? []).filter((r) => !BANK_MODES.includes(r.method));
  const bank = (rows ?? []).filter((r) => BANK_MODES.includes(r.method));
  const group = (title: string, list: CashRow[]) => (
    <>
      <tr className="bg-slate-50 text-xs font-semibold text-slate-600">
        <td className="py-1.5 pl-2" colSpan={5}>{title}</td>
      </tr>
      {list.map((r) => (
        <tr key={r.method}>
          <td className="py-1.5 pl-4">{MODE_LABEL[r.method]}</td>
          <td className="py-1.5 text-right">{inr(r.opening)}</td>
          <td className="py-1.5 text-right text-emerald-700">{inr(r.money_in)}</td>
          <td className="py-1.5 text-right text-red-700">{inr(r.money_out)}</td>
          <td className="py-1.5 pr-2 text-right font-medium">{inr(r.closing)}</td>
        </tr>
      ))}
      <tr className="font-medium">
        <td className="py-1.5 pl-4">Total {title.toLowerCase()}</td>
        <td className="py-1.5 text-right">{inr(sum(list, "opening"))}</td>
        <td className="py-1.5 text-right">{inr(sum(list, "money_in"))}</td>
        <td className="py-1.5 text-right">{inr(sum(list, "money_out"))}</td>
        <td className="py-1.5 pr-2 text-right">{inr(sum(list, "closing"))}</td>
      </tr>
    </>
  );
  return (
    <Card title="Cash and bank book">
      {error && <Alert>{error}</Alert>}
      <div className="mb-3 flex flex-wrap gap-2">
        <Input type="date" className="w-auto" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} aria-label="From" />
        <Input type="date" className="w-auto" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} aria-label="To" />
        {branches.length > 1 && (
          <Select className="w-auto" value={branch} onChange={(e) => setBranch(e.target.value)} aria-label="Branch">
            <option value="">All branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </Select>
        )}
      </div>
      {rows === null ? (
        <Spinner />
      ) : rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-2 pl-2">Mode</th>
                <th className="py-2 text-right">Opening</th>
                <th className="py-2 text-right">Money in</th>
                <th className="py-2 text-right">Money out</th>
                <th className="py-2 pr-2 text-right">Closing</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {cash.length > 0 && group("Cash", cash)}
              {bank.length > 0 && group("Bank", bank)}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-slate-500">
            Money in is customer receipts; money out is refunds (expenses join here in a later update). Opening counts everything recorded before the first date.
          </p>
        </div>
      ) : (
        <Empty>No money recorded yet.</Empty>
      )}
    </Card>
  );
}
