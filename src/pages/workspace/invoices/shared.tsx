import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase, type Tables } from "../../../lib/supabase";
import type { Database } from "../../../lib/database.types";
import { useAuth } from "../../../lib/auth";
import { useWorkspace } from "../../../lib/workspace";
import { date, inr, MODE_LABEL, MODES, type PaymentMode } from "../../../lib/format";
import { useFileUrl } from "../../../lib/files";
import { Attachments } from "../../../components/Files";
import { ProductPicker } from "../../../components/ProductPicker";
import { UpiQr } from "../../../components/UpiQr";
import { useBranches } from "../../../lib/branches";
import { rateBeforeTax, specLines, type CatalogItem } from "../../../lib/catalog";
import { stateName, useGstStates, type GstState } from "../../../lib/gst";
import type { Branch } from "../../../lib/branches";
import { Alert, Badge, Button, Card, Drawer, Empty, Field, Input, Modal, Select, Spinner, Textarea } from "../../../components/ui";

// ---------------------------------------------------------------------------
// Types and small helpers
// ---------------------------------------------------------------------------
export type InvoiceRow = Database["public"]["Views"]["invoices_with_status"]["Row"];
export type Settings = Tables<"workspace_settings">;
export type Client = Pick<Tables<"clients">, "id" | "company_name" | "contact_person" | "email" | "phone" | "address" | "gstin" | "status">;
export type Item = Tables<"invoice_items">;
export type Payment = Tables<"invoice_payments">;
export type DisplayStatus = "draft" | "pending" | "partial" | "paid" | "overdue" | "issued" | "cancelled";

export const STATUS_LABEL: Record<DisplayStatus, string> = {
  draft: "Draft",
  pending: "Pending",
  partial: "Partly paid",
  paid: "Paid",
  overdue: "Overdue",
  issued: "Issued",
  cancelled: "Cancelled",
};
export const STATUS_TONE: Record<DisplayStatus, string> = {
  draft: "bg-slate-100 text-slate-700",
  pending: "bg-amber-100 text-amber-800",
  partial: "bg-sky-100 text-sky-800",
  issued: "bg-violet-100 text-violet-800",
  paid: "bg-green-100 text-green-700",
  overdue: "bg-red-100 text-red-700",
  cancelled: "bg-slate-100 text-slate-500 line-through",
};

export function StatusBadge({ status }: { status: string | null }) {
  const s = (status ?? "draft") as DisplayStatus;
  return <Badge tone={STATUS_TONE[s] ?? STATUS_TONE.draft}>{STATUS_LABEL[s] ?? s}</Badge>;
}

export type DocKind = "tax_invoice" | "bill_of_supply" | "credit_note" | "debit_note";
export const KIND_LABEL: Record<string, string> = {
  tax_invoice: "Tax invoice",
  bill_of_supply: "Bill of supply",
  credit_note: "Credit note",
  debit_note: "Debit note",
};
export const KIND_TITLE: Record<string, string> = {
  tax_invoice: "TAX INVOICE",
  bill_of_supply: "BILL OF SUPPLY",
  credit_note: "CREDIT NOTE",
  debit_note: "DEBIT NOTE",
};

// Drafts get their number when they are sent.
export const invNo = (i: { invoice_number?: string | null }) => i.invoice_number || "Draft";

// Local calendar dates as YYYY-MM-DD.
export function todayIso() {
  return new Date().toLocaleDateString("en-CA");
}
export function addDays(iso: string, n: number) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function monthStart(iso: string) {
  return iso.slice(0, 7) + "-01";
}
export function nextMonthStart(iso: string) {
  const d = new Date(monthStart(iso) + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function friendlyError(message: string) {
  if (/invoices_workspace_id_invoice_number_key|duplicate key/.test(message)) return "That invoice number is already used. Pick another or leave it empty.";
  return message;
}

// Indian numbering: lakh and crore.
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function two(n: number) {
  return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
}
function three(n: number) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? ONES[h] + " Hundred" : "", r ? two(r) : ""].filter(Boolean).join(" ");
}
function indian(n: number): string {
  if (n === 0) return "";
  const crore = Math.floor(n / 1e7);
  const lakh = Math.floor(n / 1e5) % 100;
  const thousand = Math.floor(n / 1000) % 100;
  const rest = n % 1000;
  return [
    crore ? indian(crore) + " Crore" : "",
    lakh ? two(lakh) + " Lakh" : "",
    thousand ? two(thousand) + " Thousand" : "",
    rest ? three(rest) : "",
  ].filter(Boolean).join(" ");
}
export function amountInWords(amount: number) {
  const rupees = Math.floor(amount);
  const paise = Math.round((amount - rupees) * 100);
  const r = rupees ? `Rupees ${indian(rupees)}` : "Rupees Zero";
  return paise ? `${r} and ${two(paise)} Paise Only` : `${r} Only`;
}

// ---------------------------------------------------------------------------
// Data hooks
// ---------------------------------------------------------------------------
export function useBillingBasics() {
  const { workspace } = useWorkspace();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [clients, setClients] = useState<Client[]>([]);
  const [loaded, setLoaded] = useState(false);
  // Bumped by reload() so the invoice-number hint picks up the new next number after a save.
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [{ data: s }, { data: c }] = await Promise.all([
        supabase.from("workspace_settings").select("*").eq("workspace_id", workspace.id).maybeSingle(),
        supabase
          .from("clients")
          .select("id, company_name, contact_person, email, phone, address, gstin, status")
          .eq("workspace_id", workspace.id)
          .order("company_name"),
      ]);
      if (cancelled) return;
      setSettings(s);
      setClients(c ?? []);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [workspace.id, version]);
  return { settings, clients, loaded, reload };
}

export function clientName(clients: Client[], id: string | null | undefined) {
  return clients.find((c) => c.id === id)?.company_name ?? "";
}

// Admin-only guard used by every page in this folder.
export function InvoicingGate({ children }: { children: ReactNode }) {
  const { isAdmin, role, hasModule } = useWorkspace();
  if (!hasModule("invoicing"))
    return (
      <Card title="Invoicing">
        <p className="text-sm text-slate-500">Invoicing is not part of your current plan. Upgrade from the Subscription page to use it.</p>
      </Card>
    );
  if (!isAdmin && role !== null)
    return (
      <Card title="Invoicing">
        <p className="text-sm text-slate-500">Only company admins can see invoices and billing.</p>
      </Card>
    );
  return <>{children}</>;
}

// ---------------------------------------------------------------------------
// Invoice editor (new or existing)
// ---------------------------------------------------------------------------
type ItemDraft = {
  id?: string;
  description: string;
  hsn_sac: string;
  quantity: string;
  rate: string;
  discount_percent: string;
  tax_rate: string;
  catalog_item_id?: string | null;
  unit?: string;
};

// Same rules as private.recalc_invoice: line discount, GST per line, discount after GST (old invoices), round off.
export function invoiceTotals(
  items: { quantity: number; rate: number; discount_percent: number; tax_rate: number }[],
  opts: { kind: string; discount: number; roundOff: boolean },
) {
  const amounts = items.map((i) => round2(i.quantity * i.rate * (1 - Math.min(i.discount_percent, 100) / 100)));
  const subtotal = round2(amounts.reduce((s, a) => s + a, 0));
  const tax = opts.kind === "bill_of_supply" ? 0 : round2(items.reduce((s, i, n) => s + round2((amounts[n] * i.tax_rate) / 100), 0));
  const before = round2(subtotal + tax - opts.discount);
  const roundOff = opts.roundOff ? round2(Math.round(before) - before) : 0;
  return { amounts, subtotal, tax, roundOff, total: Math.max(0, round2(before + roundOff)) };
}

// Inside the state: CGST + SGST. Another state: IGST.
export function isInterState(supplyState: string | null | undefined, homeState: string | null | undefined) {
  return !!supplyState && !!homeState && supplyState !== homeState;
}

export type NoteStart = { kind: "credit_note" | "debit_note"; original: InvoiceRow };

export function InvoiceEditor({
  invoiceId,
  settings,
  clients,
  defaultClientId,
  note,
  onClose,
  onSaved,
}: {
  invoiceId: string | null;
  settings: Settings | null;
  clients: Client[];
  defaultClientId?: string;
  note?: NoteStart;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const { workspace } = useWorkspace();
  const states = useGstStates();
  const terms = settings?.default_payment_terms_days ?? 15;
  const gstOn = (settings?.gst_status ?? "regular") === "regular";
  const taxDefault = gstOn ? String(settings?.default_tax_rate ?? 18) : "0";
  const blankItem = (): ItemDraft => ({ description: "", hsn_sac: "", quantity: "1", rate: "", discount_percent: "", tax_rate: taxDefault });

  const [loading, setLoading] = useState(!!invoiceId || !!note);
  const [status, setStatus] = useState<string>("draft");
  const [paid, setPaid] = useState(0);
  const [kind, setKind] = useState<string>(note?.kind ?? (gstOn ? "tax_invoice" : "bill_of_supply"));
  const [originalId, setOriginalId] = useState<string | null>(note?.original.id ?? null);
  const [originalNo, setOriginalNo] = useState<string>(note ? invNo(note.original) : "");
  const [form, setForm] = useState({
    client_id: note?.original.client_id ?? defaultClientId ?? "",
    invoice_number: "",
    issue_date: todayIso(),
    due_date: note ? todayIso() : addDays(todayIso(), terms),
    supply_state: note?.original.supply_state ?? settings?.state_code ?? "",
    place_text: "",
    discount_amount: "",
    round_off: true,
    note_reason: "",
    notes: "",
    terms: "",
  });
  const [dueTouched, setDueTouched] = useState(false);
  const [items, setItems] = useState<ItemDraft[]>([blankItem()]);
  // Set once a new invoice is saved, so saving again updates it instead of adding a second one.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const { branches } = useBranches(workspace.id);
  const [branchId, setBranchId] = useState<string>(note?.original.branch_id ?? "");
  const [picking, setPicking] = useState(false);
  const [nextNumber, setNextNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isNote = kind === "credit_note" || kind === "debit_note";

  const toDraft = (i: Item): ItemDraft => ({
    id: i.id,
    description: i.description,
    hsn_sac: i.hsn_sac ?? "",
    quantity: String(i.quantity),
    rate: String(i.rate),
    discount_percent: Number(i.discount_percent) ? String(i.discount_percent) : "",
    tax_rate: String(i.tax_rate),
    catalog_item_id: i.catalog_item_id,
    unit: i.unit ?? "",
  });

  useEffect(() => {
    if (!invoiceId && note) {
      // A credit or debit note starts with the invoice's lines, ready to change.
      supabase
        .from("invoice_items")
        .select("*")
        .eq("invoice_id", note.original.id!)
        .order("position")
        .then(({ data }) => {
          const rows = (data ?? []).map((i) => ({ ...toDraft(i), id: undefined }));
          setItems(rows.length ? rows : [blankItem()]);
          setLoading(false);
        });
      return;
    }
    if (!invoiceId) return;
    (async () => {
      const [{ data: inv, error: e1 }, { data: its }] = await Promise.all([
        supabase.from("invoices").select("*").eq("workspace_id", workspace.id).eq("id", invoiceId).single(),
        supabase.from("invoice_items").select("*").eq("workspace_id", workspace.id).eq("invoice_id", invoiceId).order("position"),
      ]);
      if (e1 || !inv) {
        setError(e1?.message ?? "Invoice not found.");
        setLoading(false);
        return;
      }
      setStatus(inv.status);
      setKind(inv.doc_kind);
      setOriginalId(inv.original_invoice_id);
      if (inv.original_invoice_id) {
        supabase.from("invoices").select("invoice_number").eq("id", inv.original_invoice_id).maybeSingle().then(({ data }) => setOriginalNo(data?.invoice_number ?? "Draft"));
      }
      setBranchId(inv.branch_id ?? "");
      setPaid(Number(inv.amount_paid) || 0);
      setDueTouched(true);
      setForm({
        client_id: inv.client_id,
        invoice_number: inv.invoice_number ?? "",
        issue_date: inv.issue_date,
        due_date: inv.due_date,
        supply_state: inv.supply_state ?? "",
        place_text: inv.supply_state ? "" : inv.place_of_supply ?? "",
        discount_amount: Number(inv.discount_amount) ? String(inv.discount_amount) : "",
        round_off: inv.round_off,
        note_reason: inv.note_reason ?? "",
        notes: inv.notes ?? "",
        terms: inv.terms ?? "",
      });
      const rows = (its ?? []).map(toDraft);
      setItems(rows.length ? rows : [blankItem()]);
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceId, workspace.id]);

  // Live preview; the database recalculates the real totals with the same rules.
  const discount = Number(form.discount_amount) || 0;
  const t = invoiceTotals(
    items.map((i) => ({
      quantity: Number(i.quantity) || 0,
      rate: Number(i.rate) || 0,
      discount_percent: Number(i.discount_percent) || 0,
      tax_rate: Number(i.tax_rate) || 0,
    })),
    { kind, discount, roundOff: form.round_off },
  );
  const { subtotal, tax, total } = t;
  const homeState = branches.find((b) => b.id === branchId)?.state_code || settings?.state_code || null;
  const inter = isInterState(form.supply_state, homeState);

  function setItem(idx: number, patch: Partial<ItemDraft>) {
    setItems(items.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  }

  // Lines from the products list; an empty first line is replaced.
  function addProducts(picked: CatalogItem[]) {
    const lines = picked.map((p) => ({
      description: [p.name, ...specLines(p.description)].join(" – ").slice(0, 500),
      hsn_sac: p.hsn_sac ?? "",
      quantity: "1",
      rate: String(rateBeforeTax(p)),
      discount_percent: "",
      tax_rate: kind === "bill_of_supply" ? "0" : String(p.tax_rate),
      catalog_item_id: p.id,
      unit: p.unit ?? "",
    }));
    const keep = items.filter((i) => i.id || i.description.trim() || i.rate);
    setItems([...keep, ...lines]);
    setPicking(false);
  }

  // The number this one will get when issued (for the hint).
  const openBranches = branches.filter((b) => b.is_active || b.id === branchId);
  const docType = kind === "tax_invoice" ? "invoice" : kind;
  useEffect(() => {
    if (invoiceId && form.invoice_number) return;
    let live = true;
    supabase
      .rpc("preview_document_number", { p_ws: workspace.id, p_type: docType, p_branch: branchId || null, p_date: form.issue_date || null })
      .then(({ data }) => live && setNextNumber(data ?? ""));
    return () => {
      live = false;
    };
  }, [workspace.id, branchId, form.issue_date, invoiceId, form.invoice_number, docType]);

  async function save(markSent: boolean) {
    setError("");
    const filled = items.filter((i) => i.description.trim());
    if (!form.client_id) return setError("Choose a client.");
    if (!filled.length) return setError("Add at least one line item with a description.");
    if (filled.some((i) => !(Number(i.quantity) > 0))) return setError("Quantity must be more than 0 on every line.");
    if (filled.some((i) => Number(i.discount_percent) > 100)) return setError("A line discount can't be more than 100%.");
    if (!isNote && form.due_date < form.issue_date) return setError("Due date cannot be before the issue date.");
    if (total < paid) return setError(`The new total (${inr(total)}) is less than what has already been paid (${inr(paid)}).`);
    if (markSent && !(subtotal > 0)) return setError("Add at least one line with a rate above ₹0 before issuing it.");
    if (isNote && !form.note_reason.trim()) return setError("Write the reason for this note, e.g. goods returned or rate difference.");
    setBusy(true);
    // One database call: the invoice and all its lines save together, or nothing does.
    const { data, error } = await supabase.rpc("save_invoice", {
      p_workspace_id: workspace.id,
      p_invoice_id: invoiceId ?? createdId ?? null,
      p_header: {
        client_id: form.client_id,
        issue_date: form.issue_date,
        due_date: isNote && kind === "credit_note" ? form.issue_date : form.due_date,
        supply_state: form.supply_state,
        place_of_supply: form.supply_state ? "" : form.place_text.trim(),
        notes: form.notes.trim(),
        terms: form.terms.trim(),
        discount_amount: discount,
        round_off: form.round_off,
        doc_kind: kind,
        note_reason: form.note_reason.trim(),
        ...(originalId && !invoiceId && !createdId ? { original_invoice_id: originalId } : {}),
        invoice_number: form.invoice_number.trim(),
        ...(status === "draft" && openBranches.length ? { branch_id: branchId || null } : {}),
      },
      p_items: filled.map((i) => ({
        id: i.id ?? null,
        description: i.description.trim(),
        hsn_sac: i.hsn_sac.trim(),
        quantity: Number(i.quantity) || 1,
        rate: Number(i.rate) || 0,
        discount_percent: Number(i.discount_percent) || 0,
        tax_rate: kind === "bill_of_supply" ? 0 : Number(i.tax_rate) || 0,
        catalog_item_id: i.catalog_item_id ?? null,
        unit: i.unit?.trim() ?? "",
      })),
      p_mark_sent: markSent,
    });
    setBusy(false);
    if (error || !data) return setError(friendlyError(error?.message ?? "Could not save."));
    setCreatedId(data);
    onSaved(data);
  }

  const label = KIND_LABEL[kind] ?? "Invoice";
  const title = invoiceId ? `Edit ${label.toLowerCase()} ${form.invoice_number || "(draft)"}` : `New ${label.toLowerCase()}`;
  if (loading)
    return (
      <Drawer title={title} onClose={onClose}>
        <Spinner />
      </Drawer>
    );

  return (
    <Drawer title={title} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save(false);
        }}
      >
        {error && <Alert>{error}</Alert>}
        {isNote && (
          <Alert tone="info">
            {kind === "credit_note"
              ? `Credit note against invoice ${originalNo}. Once issued, it comes off what the client still owes on that invoice.`
              : `Debit note against invoice ${originalNo}, for an extra amount the client has to pay.`}
          </Alert>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {!isNote && (
            <Field label="Type" hint={kind === "bill_of_supply" ? "No GST is charged on a bill of supply." : "With CGST + SGST or IGST."}>
              <Select value={kind} disabled={status !== "draft"} onChange={(e) => setKind(e.target.value)}>
                <option value="tax_invoice">Tax invoice</option>
                <option value="bill_of_supply">Bill of supply (no GST)</option>
              </Select>
            </Field>
          )}
          <Field label="Client">
            <Select required value={form.client_id} disabled={isNote} onChange={(e) => setForm({ ...form, client_id: e.target.value })}>
              <option value="">Choose a client…</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.company_name}
                  {c.status !== "active" ? " (inactive)" : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Number" hint={form.invoice_number || !nextNumber ? undefined : `Leave empty to use the next number (${nextNumber}) when it is issued.`}>
            <Input value={form.invoice_number} onChange={(e) => setForm({ ...form, invoice_number: e.target.value })} placeholder="Automatic" />
          </Field>
          <Field label="Date">
            <Input
              type="date"
              required
              value={form.issue_date}
              onChange={(e) =>
                setForm({ ...form, issue_date: e.target.value, due_date: dueTouched || !e.target.value || isNote ? form.due_date : addDays(e.target.value, terms) })
              }
            />
          </Field>
          {kind !== "credit_note" && (
            <Field label="Due date" hint={isNote ? undefined : `Default: ${terms} days after the issue date.`}>
              <Input
                type="date"
                required
                value={form.due_date}
                onChange={(e) => {
                  setDueTouched(true);
                  setForm({ ...form, due_date: e.target.value });
                }}
              />
            </Field>
          )}
          <Field label="Place of supply" hint={form.place_text ? `Was: ${form.place_text}. Choose the state from the list.` : "Customer's state. Another state means IGST."}>
            <Select value={form.supply_state} onChange={(e) => setForm({ ...form, supply_state: e.target.value })}>
              <option value="">Not set (same state)</option>
              {states.map((st) => (
                <option key={st.code} value={st.code}>{st.name} ({st.code})</option>
              ))}
            </Select>
          </Field>
          {openBranches.length > 0 && (
            <Field label="Branch" hint={status === "draft" ? "Sets the address, GSTIN and number series." : "Can't change after it is issued."}>
              <Select value={branchId} disabled={status !== "draft" || isNote} onChange={(e) => setBranchId(e.target.value)}>
                <option value="">Your branch (automatic)</option>
                {openBranches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </Select>
            </Field>
          )}
          {Number(form.discount_amount) > 0 && (
            <Field label="Discount after GST (₹)" hint="Old style. Use the line Disc % instead so GST is worked out on the discounted price.">
              <Input type="number" min="0" step="0.01" value={form.discount_amount} onChange={(e) => setForm({ ...form, discount_amount: e.target.value })} />
            </Field>
          )}
          {isNote && (
            <div className="sm:col-span-2">
              <Field label="Reason">
                <Input value={form.note_reason} maxLength={500} placeholder="e.g. 2 chairs returned, rate difference, extra delivery charge" onChange={(e) => setForm({ ...form, note_reason: e.target.value })} />
              </Field>
            </div>
          )}
        </div>

        <div>
          <div className="mb-2 text-sm font-medium text-slate-700">Line items</div>
          <div className="space-y-3">
            {items.map((it, idx) => (
              <div key={it.id ?? `new-${idx}`} className="rounded-md bg-slate-50 p-3 ring-1 ring-slate-200">
                <div className="grid gap-2 sm:grid-cols-6">
                  <div className="sm:col-span-4">
                    <Input placeholder="Description (e.g. Teak dining table, 6 seater)" value={it.description} onChange={(e) => setItem(idx, { description: e.target.value })} />
                  </div>
                  <div className="sm:col-span-2">
                    <Input placeholder="HSN/SAC" value={it.hsn_sac} onChange={(e) => setItem(idx, { hsn_sac: e.target.value })} />
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-[4.5rem_4.5rem_minmax(7rem,1fr)_4.5rem_4.5rem_minmax(6rem,auto)]">
                  <label className="text-xs text-slate-500">
                    Qty
                    <Input type="number" min="0.001" step="any" value={it.quantity} onChange={(e) => setItem(idx, { quantity: e.target.value })} />
                  </label>
                  <label className="text-xs text-slate-500">
                    Unit
                    <Input value={it.unit ?? ""} maxLength={20} placeholder="Nos" onChange={(e) => setItem(idx, { unit: e.target.value })} />
                  </label>
                  <label className="text-xs text-slate-500">
                    Rate ₹ (before GST)
                    <Input type="number" min="0" step="0.01" value={it.rate} onChange={(e) => setItem(idx, { rate: e.target.value })} />
                  </label>
                  <label className="text-xs text-slate-500">
                    Disc %
                    <Input type="number" min="0" max="100" step="0.01" value={it.discount_percent} onChange={(e) => setItem(idx, { discount_percent: e.target.value })} />
                  </label>
                  <label className="text-xs text-slate-500">
                    GST %
                    <Input type="number" min="0" max="100" step="0.01" disabled={kind === "bill_of_supply"} value={kind === "bill_of_supply" ? "0" : it.tax_rate} onChange={(e) => setItem(idx, { tax_rate: e.target.value })} />
                  </label>
                  <div className="flex flex-col justify-end pb-2 text-right text-sm">
                    <span className="text-xs text-slate-500">Amount</span>
                    <span className="font-medium tabular-nums">{inr(t.amounts[idx])}</span>
                  </div>
                </div>
                {items.length > 1 && (
                  <div className="mt-1 text-right">
                    <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => setItems(items.filter((_, i) => i !== idx))}>
                      Remove
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => setItems([...items, blankItem()])}>
              + Add line
            </Button>
            <Button type="button" variant="secondary" onClick={() => setPicking(true)}>
              + Add from products
            </Button>
          </div>
          {picking && <ProductPicker onPick={addProducts} onClose={() => setPicking(false)} />}
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.round_off} onChange={(e) => setForm({ ...form, round_off: e.target.checked })} /> Round off the total to the nearest rupee
          </label>
          <div className="ml-auto w-full max-w-xs space-y-1 text-sm">
            <Row label="Taxable value" value={inr(subtotal)} />
            {kind !== "bill_of_supply" &&
              (inter ? (
                <Row label="IGST" value={inr(tax)} />
              ) : (
                <>
                  <Row label="CGST" value={inr(Math.floor((tax * 100) / 2) / 100)} />
                  <Row label="SGST" value={inr(round2(tax - Math.floor((tax * 100) / 2) / 100))} />
                </>
              ))}
            {discount > 0 && <Row label="Discount" value={`− ${inr(discount)}`} />}
            {t.roundOff !== 0 && <Row label="Round off" value={inr(t.roundOff)} />}
            <div className="flex justify-between border-t border-slate-200 pt-1 text-base font-semibold">
              <span>Total</span>
              <span>{inr(total)}</span>
            </div>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Notes for the client">
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
          <Field label="Terms">
            <Textarea value={form.terms} onChange={(e) => setForm({ ...form, terms: e.target.value })} placeholder="e.g. Payment within 15 days. Goods once sold will not be taken back." />
          </Field>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
          {status === "draft" ? (
            <>
              <Button type="submit" variant="secondary" disabled={busy}>Save as draft</Button>
              <Button type="button" disabled={busy} onClick={() => save(true)}>{isNote ? "Save and issue" : "Save and mark as sent"}</Button>
            </>
          ) : (
            <Button type="submit" disabled={busy}>Save changes</Button>
          )}
        </div>
      </form>
    </Drawer>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-slate-500">{label}</span>
      <span>{value}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Record payment
// ---------------------------------------------------------------------------
export function PaymentModal({ invoice, onClose, onSaved }: { invoice: InvoiceRow; onClose: () => void; onSaved: () => void }) {
  const { workspace } = useWorkspace();
  const { session } = useAuth();
  const balance = Number(invoice.balance_due ?? 0);
  const [form, setForm] = useState({
    amount: balance ? String(balance) : "",
    paid_on: todayIso(),
    method: "bank_transfer" as PaymentMode,
    reference_no: "",
    notes: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setError("");
    const amount = Number(form.amount);
    if (!(amount > 0)) return setError("Enter an amount above zero.");
    if (amount > balance) return setError(`This is more than the balance due (${inr(balance)}).`);
    setBusy(true);
    const { error } = await supabase.from("invoice_payments").insert({
      invoice_id: invoice.id!,
      workspace_id: workspace.id,
      amount,
      paid_on: form.paid_on,
      method: form.method,
      reference_no: form.reference_no.trim() || null,
      notes: form.notes.trim() || null,
      recorded_by: session?.user.id ?? null,
    });
    setBusy(false);
    if (error) return setError(error.message);
    onSaved();
  }

  const over = Number(form.amount) > balance && balance > 0;
  return (
    <Modal title={`Record payment · ${invNo(invoice)}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {error && <Alert>{error}</Alert>}
        <p className="text-sm text-slate-500">
          Total {inr(invoice.total)} · Paid {inr(invoice.amount_paid)} · <span className="font-medium text-slate-700">Balance {inr(balance)}</span>
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Amount (₹)" hint={over ? "This is more than the balance due, so it can't be saved." : undefined}>
            <Input type="number" min="0.01" max={balance || undefined} step="0.01" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </Field>
          <Field label="Paid on">
            <Input type="date" required value={form.paid_on} onChange={(e) => setForm({ ...form, paid_on: e.target.value })} />
          </Field>
          <Field label="Payment method">
            <Select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as PaymentMode })}>
              {MODES.map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </Select>
          </Field>
          <Field label="UTR / reference no.">
            <Input value={form.reference_no} onChange={(e) => setForm({ ...form, reference_no: e.target.value })} placeholder="e.g. UTR or cheque number" />
          </Field>
        </div>
        <Field label="Notes">
          <Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Field>
        <p className="text-xs text-slate-500">Got a receipt or screenshot? Attach it to the invoice under Files.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>Save payment</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Printable invoice document
// ---------------------------------------------------------------------------
type DocProps = {
  invoice: InvoiceRow;
  items: Item[];
  client: Client | undefined;
  settings: Settings | null;
  branch?: Branch | null;
  states?: GstState[];
  originalNo?: string;
  logoUrl?: string | null;
};

// Seller details: the branch's address and GSTIN when it has its own.
function seller(settings: Settings | null, branch: Branch | null | undefined, states: GstState[]) {
  const name = settings?.legal_name || settings?.company_name || "";
  const addr = branch?.address
    ? [branch.address, [branch.city, stateName(states, branch.state_code), branch.postal_code].filter(Boolean).join(", ")]
    : [settings?.address, [settings?.city, settings?.state, settings?.postal_code].filter(Boolean).join(", "), settings?.country];
  const stateCode = branch?.state_code || settings?.state_code || null;
  return {
    name,
    address: addr.filter(Boolean).join("\n"),
    phone: branch?.phone || settings?.phone,
    gstin: branch?.gstin || settings?.gstin,
    stateCode,
    stateLabel: stateCode ? `${stateName(states, stateCode)} (${stateCode})` : settings?.state ?? "",
  };
}

// GST summary by HSN/SAC and rate (needed on tax invoices).
function hsnSummary(items: Item[], inter: boolean) {
  const map = new Map<string, { hsn: string; rate: number; taxable: number; tax: number }>();
  for (const i of items) {
    const key = `${i.hsn_sac ?? ""}|${Number(i.tax_rate)}`;
    const row = map.get(key) ?? { hsn: i.hsn_sac ?? "", rate: Number(i.tax_rate), taxable: 0, tax: 0 };
    row.taxable = round2(row.taxable + Number(i.amount));
    row.tax = round2(row.tax + round2((Number(i.amount) * Number(i.tax_rate)) / 100));
    map.set(key, row);
  }
  return [...map.values()].map((r) => ({ ...r, cgst: inter ? 0 : Math.floor((r.tax * 100) / 2) / 100, igst: inter ? r.tax : 0 }));
}

export function InvoiceDocument({ invoice, items, client, settings, branch, states = [], originalNo, logoUrl }: DocProps) {
  const kind = invoice.doc_kind ?? "tax_invoice";
  const gst = kind !== "bill_of_supply";
  const s = seller(settings, branch, states);
  const inter = Number(invoice.igst_total) > 0 || isInterState(invoice.supply_state, s.stateCode);
  const balance = Number(invoice.balance_due ?? 0);
  const hasDisc = items.some((i) => Number(i.discount_percent) > 0);
  const summary = gst ? hsnSummary(items, inter) : [];
  const pos = invoice.supply_state ? `${stateName(states, invoice.supply_state) || invoice.place_of_supply} (${invoice.supply_state})` : invoice.place_of_supply;
  return (
    <div className="invoice-doc bg-white text-sm text-slate-800">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-300 pb-4">
        <div>
          {logoUrl && <img src={logoUrl} alt="" className="mb-2 max-h-16 max-w-[180px] object-contain" />}
          <div className="text-xl font-bold">{s.name}</div>
          {s.address && <div className="whitespace-pre-line text-slate-600">{s.address}</div>}
          <div className="text-slate-600">{[s.phone, settings?.email, settings?.website].filter(Boolean).join(" · ")}</div>
          {s.gstin && <div className="mt-1">GSTIN: <span className="font-medium">{s.gstin}</span></div>}
          {settings?.pan && <div>PAN: {settings.pan}</div>}
          {s.stateLabel && <div>State: {s.stateLabel}</div>}
        </div>
        <div className="text-right">
          <div className="text-2xl font-bold tracking-wide text-slate-700">{KIND_TITLE[kind] ?? "INVOICE"}</div>
          <div className="mt-1">No: <span className="font-medium">{invNo(invoice)}</span></div>
          <div>Date: {date(invoice.issue_date)}</div>
          {kind !== "credit_note" && <div>Due: {date(invoice.due_date)}</div>}
          {originalNo && <div>Against invoice: <span className="font-medium">{originalNo}</span></div>}
          {invoice.period_start && (
            <div className="text-slate-600">Period: {date(invoice.period_start)} – {date(invoice.period_end)}</div>
          )}
        </div>
      </div>

      <div className="grid gap-4 py-4 sm:grid-cols-2">
        <div>
          <div className="text-xs font-semibold uppercase text-slate-500">Bill to</div>
          <div className="font-medium">{client?.company_name}</div>
          {client?.contact_person && <div>{client.contact_person}</div>}
          {client?.address && <div className="whitespace-pre-line text-slate-600">{client.address}</div>}
          {[client?.phone, client?.email].filter(Boolean).length > 0 && (
            <div className="text-slate-600">{[client?.phone, client?.email].filter(Boolean).join(" · ")}</div>
          )}
          {client?.gstin && <div>GSTIN: {client.gstin}</div>}
        </div>
        <div className="space-y-0.5 sm:text-right">
          {pos && (
            <div>
              <span className="text-xs font-semibold uppercase text-slate-500">Place of supply: </span>
              {pos}
            </div>
          )}
          {gst && <div className="text-xs text-slate-500">Reverse charge: {invoice.reverse_charge ? "Yes" : "No"}</div>}
          {invoice.note_reason && <div className="text-slate-600">Reason: {invoice.note_reason}</div>}
        </div>
      </div>

      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-y border-slate-300 bg-slate-50 text-xs uppercase text-slate-600">
            <th className="px-2 py-2">#</th>
            <th className="px-2 py-2">Description</th>
            <th className="px-2 py-2">HSN/SAC</th>
            <th className="px-2 py-2 text-right">Qty</th>
            <th className="px-2 py-2 text-right">Rate</th>
            {hasDisc && <th className="px-2 py-2 text-right">Disc</th>}
            {gst && <th className="px-2 py-2 text-right">GST</th>}
            <th className="px-2 py-2 text-right">{gst ? "Taxable" : "Amount"}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i, n) => (
            <tr key={i.id} className="border-b border-slate-200 align-top">
              <td className="px-2 py-2">{n + 1}</td>
              <td className="px-2 py-2">{i.description}</td>
              <td className="px-2 py-2">{i.hsn_sac}</td>
              <td className="px-2 py-2 text-right">{Number(i.quantity)}{i.unit ? ` ${i.unit}` : ""}</td>
              <td className="px-2 py-2 text-right">{inr(i.rate)}</td>
              {hasDisc && <td className="px-2 py-2 text-right">{Number(i.discount_percent) ? `${Number(i.discount_percent)}%` : ""}</td>}
              {gst && <td className="px-2 py-2 text-right">{Number(i.tax_rate)}%</td>}
              <td className="px-2 py-2 text-right">{inr(i.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-4 flex flex-wrap justify-between gap-6">
        <div className="max-w-sm flex-1 space-y-3">
          <div>
            <div className="text-xs font-semibold uppercase text-slate-500">Amount in words</div>
            <div className="italic">{amountInWords(Number(invoice.total ?? 0))}</div>
          </div>
          {settings?.bank_details && kind !== "credit_note" && (
            <div>
              <div className="text-xs font-semibold uppercase text-slate-500">Bank details</div>
              <div className="whitespace-pre-line">{settings.bank_details}</div>
            </div>
          )}
          {settings?.upi_id && balance > 0 && invoice.status !== "cancelled" && (
            <div className="flex items-center gap-3">
              <UpiQr upiId={settings.upi_id} payee={settings.upi_name || settings.legal_name || settings.company_name || ""} amount={balance} note={invNo(invoice)} size={96} />
              <div className="text-xs text-slate-600">
                <div className="font-semibold uppercase text-slate-500">Scan to pay {inr(balance)}</div>
                <div>UPI: {settings.upi_id}</div>
              </div>
            </div>
          )}
        </div>
        <div className="w-full max-w-xs space-y-1">
          <Row label={gst ? "Taxable value" : "Subtotal"} value={inr(invoice.subtotal)} />
          {gst &&
            (inter ? (
              <Row label="IGST" value={inr(invoice.igst_total || invoice.tax_total)} />
            ) : (
              <>
                <Row label="CGST" value={inr(invoice.cgst_total ?? Math.floor((Number(invoice.tax_total) * 100) / 2) / 100)} />
                <Row label="SGST" value={inr(invoice.sgst_total ?? round2(Number(invoice.tax_total) - Math.floor((Number(invoice.tax_total) * 100) / 2) / 100))} />
              </>
            ))}
          {Number(invoice.discount_amount) > 0 && <Row label="Discount" value={`− ${inr(invoice.discount_amount)}`} />}
          {Number(invoice.round_off_amount) !== 0 && <Row label="Round off" value={inr(invoice.round_off_amount)} />}
          <div className="flex justify-between border-t border-slate-300 pt-1 text-base font-bold">
            <span>Total</span>
            <span>{inr(invoice.total)}</span>
          </div>
          {kind !== "credit_note" && (Number(invoice.amount_paid) > 0 || Number(invoice.amount_credited) > 0) && (
            <>
              {Number(invoice.amount_credited) > 0 && <Row label="Credit notes" value={`− ${inr(invoice.amount_credited)}`} />}
              {Number(invoice.amount_paid) > 0 && <Row label="Paid" value={inr(invoice.amount_paid)} />}
              <div className="flex justify-between font-semibold">
                <span>Balance due</span>
                <span>{inr(balance)}</span>
              </div>
            </>
          )}
        </div>
      </div>

      {summary.length > 0 && Number(invoice.tax_total) > 0 && (
        <table className="mt-4 w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-y border-slate-300 bg-slate-50 uppercase text-slate-600">
              <th className="px-2 py-1">HSN/SAC</th>
              <th className="px-2 py-1 text-right">Taxable</th>
              <th className="px-2 py-1 text-right">Rate</th>
              {inter ? <th className="px-2 py-1 text-right">IGST</th> : <><th className="px-2 py-1 text-right">CGST</th><th className="px-2 py-1 text-right">SGST</th></>}
              <th className="px-2 py-1 text-right">Total tax</th>
            </tr>
          </thead>
          <tbody>
            {summary.map((r) => (
              <tr key={`${r.hsn}|${r.rate}`} className="border-b border-slate-200">
                <td className="px-2 py-1">{r.hsn || "–"}</td>
                <td className="px-2 py-1 text-right">{inr(r.taxable)}</td>
                <td className="px-2 py-1 text-right">{r.rate}%</td>
                {inter ? <td className="px-2 py-1 text-right">{inr(r.igst)}</td> : <><td className="px-2 py-1 text-right">{inr(r.cgst)}</td><td className="px-2 py-1 text-right">{inr(round2(r.tax - r.cgst))}</td></>}
                <td className="px-2 py-1 text-right">{inr(r.tax)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {kind === "bill_of_supply" && settings?.gst_status === "composition" && (
        <div className="mt-3 text-xs text-slate-600">Composition taxable person, not eligible to collect tax on supplies.</div>
      )}

      {(invoice.notes || invoice.terms) && (
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {invoice.notes && (
            <div>
              <div className="text-xs font-semibold uppercase text-slate-500">Notes</div>
              <div className="whitespace-pre-line">{invoice.notes}</div>
            </div>
          )}
          {invoice.terms && (
            <div>
              <div className="text-xs font-semibold uppercase text-slate-500">Terms</div>
              <div className="whitespace-pre-line">{invoice.terms}</div>
            </div>
          )}
        </div>
      )}

      <div className="mt-8 flex justify-end">
        <div className="text-center">
          <div className="h-12" />
          <div className="border-t border-slate-400 px-6 pt-1 text-xs">For {s.name}<br />Authorised signatory</div>
        </div>
      </div>
      {settings?.invoice_footer && <div className="mt-6 border-t border-slate-200 pt-3 text-center text-xs text-slate-500 whitespace-pre-line">{settings.invoice_footer}</div>}
    </div>
  );
}

// 80 mm roll printer (shop counter bill).
export function ThermalDocument({ invoice, items, client, settings, branch, states = [], originalNo }: DocProps) {
  const kind = invoice.doc_kind ?? "tax_invoice";
  const gst = kind !== "bill_of_supply";
  const s = seller(settings, branch, states);
  const inter = Number(invoice.igst_total) > 0;
  const line = "border-t border-dashed border-black";
  return (
    <div className="thermal-doc mx-auto w-[72mm] bg-white font-mono text-[11px] leading-tight text-black">
      <div className="text-center">
        <div className="text-sm font-bold">{s.name}</div>
        {s.address && <div className="whitespace-pre-line">{s.address}</div>}
        {s.phone && <div>Ph: {s.phone}</div>}
        {s.gstin && <div>GSTIN: {s.gstin}</div>}
        <div className="mt-1 font-bold">{KIND_TITLE[kind]}</div>
      </div>
      <div className={`${line} mt-1 pt-1`}>
        <div className="flex justify-between"><span>No: {invNo(invoice)}</span><span>{date(invoice.issue_date)}</span></div>
        {originalNo && <div>Against: {originalNo}</div>}
        {client?.company_name && <div>To: {client.company_name}</div>}
        {client?.gstin && <div>GSTIN: {client.gstin}</div>}
      </div>
      <div className={`${line} mt-1 pt-1`}>
        {items.map((i) => (
          <div key={i.id} className="mb-1">
            <div>{i.description}</div>
            <div className="flex justify-between">
              <span>
                {Number(i.quantity)} x {Number(i.rate).toFixed(2)}
                {Number(i.discount_percent) ? ` -${Number(i.discount_percent)}%` : ""}
                {gst ? ` @${Number(i.tax_rate)}%` : ""}
              </span>
              <span>{Number(i.amount).toFixed(2)}</span>
            </div>
          </div>
        ))}
      </div>
      <div className={`${line} pt-1`}>
        <div className="flex justify-between"><span>Taxable</span><span>{Number(invoice.subtotal).toFixed(2)}</span></div>
        {gst && Number(invoice.tax_total) > 0 &&
          (inter ? (
            <div className="flex justify-between"><span>IGST</span><span>{Number(invoice.igst_total).toFixed(2)}</span></div>
          ) : (
            <>
              <div className="flex justify-between"><span>CGST</span><span>{Number(invoice.cgst_total).toFixed(2)}</span></div>
              <div className="flex justify-between"><span>SGST</span><span>{Number(invoice.sgst_total).toFixed(2)}</span></div>
            </>
          ))}
        {Number(invoice.discount_amount) > 0 && <div className="flex justify-between"><span>Discount</span><span>-{Number(invoice.discount_amount).toFixed(2)}</span></div>}
        {Number(invoice.round_off_amount) !== 0 && <div className="flex justify-between"><span>Round off</span><span>{Number(invoice.round_off_amount).toFixed(2)}</span></div>}
        <div className="flex justify-between text-sm font-bold"><span>TOTAL</span><span>₹{Number(invoice.total).toFixed(2)}</span></div>
      </div>
      {settings?.upi_id && Number(invoice.balance_due) > 0 && invoice.status !== "cancelled" && (
        <div className={`${line} mt-1 flex flex-col items-center pt-1`}>
          <UpiQr upiId={settings.upi_id} payee={settings.upi_name || s.name} amount={Number(invoice.balance_due)} note={invNo(invoice)} size={110} />
          <div>Scan to pay ₹{Number(invoice.balance_due).toFixed(2)}</div>
        </div>
      )}
      <div className={`${line} mt-1 pt-1 text-center`}>{settings?.invoice_footer || "Thank you! Visit again."}</div>
    </div>
  );
}

const PRINT_CSS = `
#invoice-print-root { display: none; }
@media print {
  @page { size: A4; margin: 12mm; }
  body > *:not(#invoice-print-root) { display: none !important; }
  #invoice-print-root { display: block !important; }
  #invoice-print-root .invoice-doc { font-size: 11pt; }
  #invoice-print-root * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}`;
const THERMAL_CSS = `
#invoice-print-root { display: none; }
@media print {
  @page { size: 80mm auto; margin: 3mm; }
  body > *:not(#invoice-print-root) { display: none !important; }
  #invoice-print-root { display: block !important; }
}`;

function PrintModal(props: DocProps & { onClose: () => void }) {
  // One signed link for both copies; the logo shows once it has loaded, then Print includes it.
  const logoKey = props.settings?.logo_path;
  const logoUrl = useFileUrl(logoKey);
  const logoLoading = !!logoKey && !logoUrl;
  const [size, setSize] = useState<"a4" | "80mm">("a4");
  const Doc = size === "a4" ? InvoiceDocument : ThermalDocument;
  return (
    <Modal wide title={`${KIND_LABEL[props.invoice.doc_kind ?? "tax_invoice"]} ${invNo(props.invoice)}`} onClose={props.onClose}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {(["a4", "80mm"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setSize(k)}
              className={`rounded-full px-3 py-1 text-sm font-medium ring-1 ${size === k ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-slate-700 ring-slate-300"}`}
            >
              {k === "a4" ? "A4" : "80 mm roll"}
            </button>
          ))}
          <span className="text-xs text-slate-500">Print, then choose “Save as PDF” for a PDF.{logoLoading && " Loading your logo…"}</span>
        </div>
        <Button onClick={() => window.print()}>Print / Save PDF</Button>
      </div>
      <div className="overflow-x-auto rounded-md p-4 ring-1 ring-slate-200">
        <div className={size === "a4" ? "min-w-[560px]" : ""}>
          <Doc {...props} logoUrl={logoUrl} />
        </div>
      </div>
      {createPortal(
        <div id="invoice-print-root">
          <style>{size === "a4" ? PRINT_CSS : THERMAL_CSS}</style>
          <Doc {...props} logoUrl={logoUrl} />
        </div>,
        document.body,
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Invoice view: summary, payments and every action, in one modal.
// Used from the invoice list, recurring page and the calendar.
// ---------------------------------------------------------------------------
export function InvoiceView({
  invoiceId,
  settings,
  clients,
  onClose,
  onChanged,
  startWith = "view",
}: {
  invoiceId: string;
  settings: Settings | null;
  clients: Client[];
  onClose: () => void;
  onChanged: () => void;
  startWith?: "view" | "pay";
}) {
  const { workspace, canWrite, isAdmin } = useWorkspace();
  const canEdit = canWrite && isAdmin;
  const [mode, setMode] = useState<"view" | "edit" | "pay" | "print" | "credit_note" | "debit_note">(startWith);
  const states = useGstStates();
  const { branches } = useBranches(workspace.id);
  const [related, setRelated] = useState<InvoiceRow[]>([]);
  const [originalNo, setOriginalNo] = useState("");
  const [invoice, setInvoice] = useState<InvoiceRow | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [{ data: inv, error: e }, { data: its }, { data: pays }] = await Promise.all([
      supabase.from("invoices_with_status").select("*").eq("workspace_id", workspace.id).eq("id", invoiceId).single(),
      supabase.from("invoice_items").select("*").eq("workspace_id", workspace.id).eq("invoice_id", invoiceId).order("position"),
      supabase.from("invoice_payments").select("*").eq("workspace_id", workspace.id).eq("invoice_id", invoiceId).order("paid_on"),
    ]);
    if (e) setError(e.message);
    setInvoice(inv);
    // Credit/debit notes made against this invoice, or the invoice this note is against.
    if (inv?.original_invoice_id) {
      const { data: o } = await supabase.from("invoices").select("invoice_number").eq("id", inv.original_invoice_id).maybeSingle();
      setOriginalNo(o?.invoice_number ?? "Draft");
    } else setOriginalNo("");
    const { data: notes } = await supabase.from("invoices_with_status").select("*").eq("original_invoice_id", invoiceId).order("issue_date");
    setRelated(notes ?? []);
    setItems(its ?? []);
    setPayments(pays ?? []);
  }, [invoiceId, workspace.id]);

  useEffect(() => {
    load();
  }, [load]);

  const changed = () => {
    load();
    onChanged();
  };

  if (!invoice)
    return (
      <Modal title="Invoice" onClose={onClose}>
        {error ? <Alert>{error}</Alert> : <Spinner />}
      </Modal>
    );

  const client = clients.find((c) => c.id === invoice.client_id);
  const st = invoice.display_status as DisplayStatus;
  const editable = canEdit && (invoice.status === "draft" || invoice.status === "pending");

  if (mode === "edit")
    return (
      <InvoiceEditor
        invoiceId={invoice.id!}
        settings={settings}
        clients={clients}
        onClose={() => setMode("view")}
        onSaved={() => {
          changed();
          setMode("view");
        }}
      />
    );
  if (mode === "pay")
    return (
      <PaymentModal
        invoice={invoice}
        onClose={() => (startWith === "pay" ? onClose() : setMode("view"))}
        onSaved={() => {
          changed();
          setMode("view");
        }}
      />
    );
  const branch = branches.find((b) => b.id === invoice.branch_id) ?? null;
  if (mode === "print")
    return (
      <PrintModal invoice={invoice} items={items} client={client} settings={settings} branch={branch} states={states} originalNo={originalNo || undefined} onClose={() => setMode("view")} />
    );
  if (mode === "credit_note" || mode === "debit_note")
    return (
      <InvoiceEditor
        invoiceId={null}
        settings={settings}
        clients={clients}
        note={{ kind: mode, original: invoice }}
        onClose={() => setMode("view")}
        onSaved={() => {
          changed();
          setMode("view");
        }}
      />
    );
  const kind = invoice.doc_kind ?? "tax_invoice";
  const isNote = kind === "credit_note" || kind === "debit_note";

  async function setStatus(status: "pending" | "cancelled") {
    if (status === "cancelled" && !confirm(`Cancel ${KIND_LABEL[kind].toLowerCase()} ${invNo(invoice!)}? It stays in your records but no longer counts.`)) return;
    setError("");
    if (status === "pending" && !(Number(invoice!.subtotal) > 0)) return setError("Add at least one line with a rate above ₹0 before sending the invoice.");
    const { error } = await supabase.from("invoices").update({ status }).eq("workspace_id", workspace.id).eq("id", invoiceId);
    if (error) return setError(error.message);
    changed();
  }

  async function deleteDraft() {
    if (!confirm(`Delete this draft? This cannot be undone.`)) return;
    const { error } = await supabase.from("invoices").delete().eq("workspace_id", workspace.id).eq("id", invoiceId);
    if (error) return setError(error.message);
    onChanged();
    onClose();
  }

  async function deletePayment(p: Payment) {
    if (!confirm(`Delete the payment of ${inr(p.amount)} from ${date(p.paid_on)}?`)) return;
    setError("");
    const { error } = await supabase.from("invoice_payments").delete().eq("workspace_id", workspace.id).eq("id", p.id);
    if (error) return setError(error.message);
    changed();
  }

  return (
    <Modal wide title={`${KIND_LABEL[kind]} ${invNo(invoice)}`} onClose={onClose}>
      <div className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="font-medium">{client?.company_name ?? "Client"}</div>
            <div className="text-sm text-slate-500">
              {date(invoice.issue_date)}
              {kind !== "credit_note" && ` · Due ${date(invoice.due_date)}`}
              {originalNo && ` · Against ${originalNo}`}
              {invoice.recurring_bill_id && " · Recurring"}
            </div>
          </div>
          <StatusBadge status={st} />
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <Stat label="Total" value={inr(invoice.total)} />
          <Stat label={Number(invoice.amount_credited) > 0 ? "Paid + credit notes" : "Paid"} value={inr(Number(invoice.amount_paid) + Number(invoice.amount_credited ?? 0))} />
          <Stat label="Balance due" value={inr(invoice.balance_due)} tone={st === "overdue" ? "text-red-600" : undefined} />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-1">Item</th>
                <th className="py-1 text-right">Qty</th>
                <th className="py-1 text-right">Rate</th>
                <th className="py-1 text-right">GST</th>
                <th className="py-1 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((i) => (
                <tr key={i.id}>
                  <td className="py-1.5">{i.description}{i.hsn_sac && <span className="text-xs text-slate-400"> · {i.hsn_sac}</span>}</td>
                  <td className="py-1.5 text-right">{Number(i.quantity)}</td>
                  <td className="py-1.5 text-right">{inr(i.rate)}</td>
                  <td className="py-1.5 text-right">{Number(i.tax_rate)}%</td>
                  <td className="py-1.5 text-right">{inr(i.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!items.length && <Empty>No line items yet.</Empty>}
        </div>

        <div>
          <div className="mb-1 text-sm font-medium">Payments</div>
          {payments.length ? (
            <ul className="divide-y divide-slate-100 text-sm">
              {payments.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div>
                    <span className="font-medium">{inr(p.amount)}</span>
                    <span className="text-slate-500"> · {date(p.paid_on)} · {MODE_LABEL[p.method]}</span>
                    {p.reference_no && <span className="text-slate-500"> · Ref {p.reference_no}</span>}
                    {p.notes && <div className="text-xs text-slate-500">{p.notes}</div>}
                  </div>
                  {canEdit && (
                    <button className="text-xs text-red-600 hover:underline" onClick={() => deletePayment(p)}>
                      Delete
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No payments recorded yet.</p>
          )}
        </div>

        {related.length > 0 && (
            <div>
              <div className="mb-1 text-sm font-medium">Credit and debit notes</div>
              <ul className="divide-y divide-slate-100 text-sm">
                {related.map((n) => (
                  <li key={n.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span>
                      {KIND_LABEL[n.doc_kind ?? ""]} {invNo(n)} · {date(n.issue_date)}
                      {n.note_reason && <span className="text-slate-500"> · {n.note_reason}</span>}
                    </span>
                    <span className="flex items-center gap-2">
                      {inr(n.total)} <StatusBadge status={n.display_status} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

        {isAdmin && (
          <Attachments
            workspaceId={workspace.id}
            entityType="invoice"
            entityId={invoice.id!}
            canUpload={canEdit}
            canDelete={() => canEdit}
          />
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
          <Button variant="secondary" onClick={() => setMode("print")}>Print / PDF</Button>
          {editable && <Button variant="secondary" onClick={() => setMode("edit")}>Edit</Button>}
          {canEdit && invoice.status === "draft" && <Button variant="secondary" onClick={() => setStatus("pending")}>{isNote ? "Issue" : "Mark as sent"}</Button>}
          {canEdit && !isNote && (invoice.status === "pending" || invoice.status === "paid") && (
            <>
              <Button variant="secondary" onClick={() => setMode("credit_note")}>Credit note</Button>
              <Button variant="secondary" onClick={() => setMode("debit_note")}>Debit note</Button>
            </>
          )}
          {canEdit && invoice.status === "draft" && !payments.length && <Button variant="danger" onClick={deleteDraft}>Delete draft</Button>}
          {canEdit && invoice.status === "pending" && <Button variant="danger" onClick={() => setStatus("cancelled")}>Cancel</Button>}
          {canEdit && invoice.status !== "cancelled" && kind !== "credit_note" && Number(invoice.balance_due) > 0 && (
            <Button onClick={() => setMode("pay")}>Record payment</Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="rounded-md bg-slate-50 p-2 ring-1 ring-slate-200">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-sm font-semibold sm:text-base ${tone ?? ""}`}>{value}</div>
    </div>
  );
}
