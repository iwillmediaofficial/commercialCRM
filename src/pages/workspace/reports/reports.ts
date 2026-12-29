import { STAGE_LABEL, type Stage } from "../leads/leadShared";
import { MODE_LABEL, type PaymentMode } from "../../../lib/format";
import {
  daysBetween,
  endTs,
  fetchAll,
  inChunks,
  istDate,
  month,
  round2,
  startTs,
  supabase,
  type Ctx,
  type Grouping,
  type Result,
  type Row,
} from "./engine";

export type ReportDef = {
  id: string;
  title: string;
  section: "Leads" | "Sales" | "Money" | "Team";
  dateUsed: string;
  noDates?: boolean;
  load: (c: Ctx) => Promise<Result>;
};

const inr0 = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
const KIND: Record<string, string> = { tax_invoice: "Tax invoice", bill_of_supply: "Bill of supply", credit_note: "Credit note", debit_note: "Debit note" };
const QSTATUS: Record<string, string> = { draft: "Draft", sent: "Sent", accepted: "Accepted", declined: "Declined", expired: "Expired", converted: "Converted" };
const DSTATUS: Record<string, string> = { draft: "Draft", pending: "Unpaid", partial: "Part paid", paid: "Paid", overdue: "Overdue", issued: "Issued", cancelled: "Cancelled" };

const g = (id: string, label: string, key: (r: Row) => string, sort?: "label" | "value"): Grouping => ({ id, label, key, sort });
const byDay = (k: string) => g("day", "Day", (r) => String(r[k] ?? ""), "label");
const byMonth = (k: string) => g("month", "Month", (r) => month(String(r[k] ?? "")), "label");

// Staff and branch filters for lead-like rows (branch = the assigned person's branch).
function leadOk(c: Ctx, assigned: string | null) {
  if (c.staff && assigned !== c.staff) return false;
  if (c.branch && (assigned ? c.memberBranch.get(assigned) : null) !== c.branch) return false;
  return true;
}
function docOk(c: Ctx, staff: string | null, branch: string | null) {
  if (c.staff && staff !== c.staff) return false;
  if (c.branch && branch !== c.branch) return false;
  return true;
}

type LeadRec = {
  id: string; name: string; source: string; stage: string; value: number | null; assigned_to: string | null;
  created_at: string; won_at: string | null; lost_at: string | null; lost_reason: string | null; campaign_details: string | null;
  first_contacted_at: string | null; follow_up_at: string | null; converted_client_id: string | null;
};
const LEAD_COLS = "id, name, source, stage, value, assigned_to, created_at, won_at, lost_at, lost_reason, campaign_details, first_contacted_at, follow_up_at, converted_client_id";

function leadRow(c: Ctx, l: LeadRec): Row {
  return {
    name: l.name,
    created: istDate(l.created_at),
    source: l.source,
    stage: STAGE_LABEL[l.stage as Stage] ?? l.stage,
    staff: c.name(l.assigned_to) || "Unassigned",
    campaign: l.campaign_details ?? "",
    value: Number(l.value ?? 0),
    won: l.stage === "won" ? 1 : 0,
    lost: l.stage === "lost" ? 1 : 0,
    won_on: istDate(l.won_at),
    lost_on: istDate(l.lost_at),
    lost_reason: l.lost_reason ?? "",
    _link: `leads?open=${l.id}`,
  };
}

type InvRec = {
  id: string; invoice_number: string | null; client_id: string; issue_date: string; due_date: string; status: string; display_status: string | null;
  doc_kind: string | null; total: number; taxable_total: number | null; tax_total: number; cgst_total: number | null; sgst_total: number | null; igst_total: number | null;
  amount_paid: number; amount_credited: number | null; balance_due: number | null; branch_id: string | null; assigned_to: string | null; created_by: string | null;
  supply_state: string | null; place_of_supply: string | null; discount_amount: number; subtotal: number;
};
const INV_COLS =
  "id, invoice_number, client_id, issue_date, due_date, status, display_status, doc_kind, total, taxable_total, tax_total, cgst_total, sgst_total, igst_total, amount_paid, amount_credited, balance_due, branch_id, assigned_to, created_by, supply_state, place_of_supply, discount_amount, subtotal";

async function invoicesIn(c: Ctx, opts: { from?: string; to?: string; open?: boolean }) {
  const list = await fetchAll<InvRec>((a, b) => {
    let q = supabase.from("invoices_with_status").select(INV_COLS).eq("workspace_id", c.ws);
    if (opts.from) q = q.gte("issue_date", opts.from);
    if (opts.to) q = q.lte("issue_date", opts.to);
    if (opts.open) q = q.eq("status", "pending").neq("doc_kind", "credit_note").gt("balance_due", 0);
    return q.order("issue_date").range(a, b) as unknown as PromiseLike<{ data: InvRec[] | null; error: { message: string } | null }>;
  });
  return list.filter((i) => docOk(c, i.assigned_to ?? i.created_by, i.branch_id));
}
// Credit notes count as minus.
const sign = (i: InvRec) => (i.doc_kind === "credit_note" ? -1 : 1);

type MoneyRec = { id: string; date: string; client_id: string | null; method: PaymentMode; amount: number; kind: string; staff: string | null; branch: string | null; number: string | null; ref: string | null };
async function moneyIn(c: Ctx, from: string | null, to: string) {
  const rec = await fetchAll<{ id: string; received_on: string; client_id: string; method: PaymentMode; amount: number; kind: string; recorded_by: string | null; branch_id: string | null; number: string | null; reference_no: string | null }>(
    (a, b) => {
      let q = supabase.from("receipts").select("id, received_on, client_id, method, amount, kind, recorded_by, branch_id, number, reference_no").eq("workspace_id", c.ws).lte("received_on", to);
      if (from) q = q.gte("received_on", from);
      return q.order("received_on").range(a, b);
    },
  );
  const leg = await fetchAll<{ id: string; paid_on: string; method: PaymentMode; amount: number; recorded_by: string | null; reference_no: string | null; invoices: unknown }>((a, b) => {
    let q = supabase
      .from("invoice_payments")
      .select("id, paid_on, method, amount, recorded_by, reference_no, invoices!inner(client_id, branch_id, invoice_number, status)")
      .eq("workspace_id", c.ws)
      .is("receipt_id", null)
      .neq("invoices.status", "cancelled")
      .lte("paid_on", to);
    if (from) q = q.gte("paid_on", from);
    return q.order("paid_on").range(a, b);
  });
  const out: MoneyRec[] = [
    ...rec.map((r) => ({ id: r.id, date: r.received_on, client_id: r.client_id, method: r.method, amount: Number(r.amount), kind: r.kind, staff: r.recorded_by, branch: r.branch_id, number: r.number, ref: r.reference_no })),
    ...leg.map((p) => {
      const inv = p.invoices as { client_id: string; branch_id: string | null; invoice_number: string | null };
      return { id: p.id, date: p.paid_on, client_id: inv.client_id, method: p.method, amount: Number(p.amount), kind: "receipt", staff: p.recorded_by, branch: inv.branch_id, number: inv.invoice_number ? `Paid ${inv.invoice_number}` : null, ref: p.reference_no };
    }),
  ];
  return out.filter((m) => docOk(c, m.staff, m.branch));
}

type ExpRec = { id: string; expense_date: string; category: string; vendor: string | null; amount: number; tax_amount: number; method: PaymentMode; branch_id: string | null; submitted_by: string | null; description: string | null };
async function expensesIn(c: Ctx, from: string | null, to: string) {
  const list = await fetchAll<ExpRec>((a, b) => {
    let q = supabase.from("expenses").select("id, expense_date, category, vendor, amount, tax_amount, method, branch_id, submitted_by, description").eq("workspace_id", c.ws).eq("status", "approved").lte("expense_date", to);
    if (from) q = q.gte("expense_date", from);
    return q.order("expense_date").range(a, b);
  });
  return list.filter((e) => !c.branch || e.branch_id === c.branch);
}

export const REPORTS: ReportDef[] = [
  // ---------------------------------------------------------------- Leads
  {
    id: "leads",
    title: "Lead report",
    section: "Leads",
    dateUsed: "Lead created date",
    async load(c) {
      const list = (await fetchAll<LeadRec>((a, b) =>
        supabase.from("leads").select(LEAD_COLS).eq("workspace_id", c.ws).gte("created_at", startTs(c.from)).lte("created_at", endTs(c.to)).order("created_at").range(a, b),
      )).filter((l) => leadOk(c, l.assigned_to));
      const rows = list.map((l) => leadRow(c, l));
      const won = list.filter((l) => l.stage === "won").length;
      return {
        tiles: [
          { label: "New leads", value: String(list.length) },
          { label: "Won so far", value: `${won} (${pct(won, list.length)})` },
          { label: "Lost", value: String(list.filter((l) => l.stage === "lost").length) },
          { label: "Not contacted", value: String(list.filter((l) => !l.first_contacted_at && l.stage !== "lost").length) },
        ],
        cols: [
          { key: "name", label: "Lead" }, { key: "created", label: "Created" }, { key: "source", label: "Source" },
          { key: "stage", label: "Stage" }, { key: "staff", label: "Assigned to" }, { key: "value", label: "Value", money: true },
        ],
        rows,
        groups: [g("source", "Source", (r) => String(r.source)), g("stage", "Stage", (r) => String(r.stage)), g("staff", "Staff", (r) => String(r.staff)), g("campaign", "Campaign", (r) => String(r.campaign)), byDay("created"), byMonth("created")],
        sum: ["won", "lost", "value"],
      };
    },
  },
  {
    id: "followups",
    title: "Follow-up report",
    section: "Leads",
    dateUsed: "Follow-up date (calls and remarks by their date)",
    async load(c) {
      const open = (await fetchAll<LeadRec>((a, b) =>
        supabase.from("leads").select(LEAD_COLS).eq("workspace_id", c.ws).not("stage", "in", "(won,lost)").not("follow_up_at", "is", null).range(a, b),
      )).filter((l) => leadOk(c, l.assigned_to));
      const acts = await fetchAll<{ id: string; lead_id: string; kind: string; outcome: string | null; created_by: string | null; created_at: string }>((a, b) =>
        supabase.from("lead_activities").select("id, lead_id, kind, outcome, created_by, created_at").eq("workspace_id", c.ws)
          .in("kind", ["call", "whatsapp", "meeting", "remark"]).gte("created_at", startTs(c.from)).lte("created_at", endTs(c.to)).range(a, b),
      );
      const done = acts.filter((x) => leadOk(c, x.created_by));
      const rows: Row[] = open.map((l) => {
        const d = istDate(l.follow_up_at);
        const status = d < c.today ? "Overdue" : d === c.today ? "Today" : "Upcoming";
        return { ...leadRow(c, l), due: d, status, _link: `leads?open=${l.id}` };
      });
      const shown = rows.filter((r) => r.status !== "Upcoming" || (String(r.due) >= c.from && String(r.due) <= c.to));
      return {
        tiles: [
          { label: "Overdue", value: String(rows.filter((r) => r.status === "Overdue").length), tone: "text-red-600" },
          { label: "Today", value: String(rows.filter((r) => r.status === "Today").length) },
          { label: "Upcoming in dates", value: String(shown.filter((r) => r.status === "Upcoming").length) },
          { label: "Calls / chats / remarks done", value: String(done.length) },
        ],
        cols: [{ key: "name", label: "Lead" }, { key: "due", label: "Follow-up" }, { key: "status", label: "Status" }, { key: "stage", label: "Stage" }, { key: "staff", label: "Assigned to" }],
        rows: shown,
        groups: [g("status", "Status", (r) => String(r.status)), g("staff", "Staff", (r) => String(r.staff)), byDay("due")],
        sum: [],
        note: `Done in these dates by person: ${[...new Set(done.map((d) => d.created_by))].map((p) => `${c.name(p) || "Someone"} ${done.filter((d) => d.created_by === p).length}`).join(", ") || "none"}.`,
      };
    },
  },
  {
    id: "conversion",
    title: "Conversion report",
    section: "Leads",
    dateUsed: "Won date (rate compares with leads created in the same dates)",
    async load(c) {
      const won = (await fetchAll<LeadRec>((a, b) =>
        supabase.from("leads").select(LEAD_COLS).eq("workspace_id", c.ws).eq("stage", "won").gte("won_at", startTs(c.from)).lte("won_at", endTs(c.to)).range(a, b),
      )).filter((l) => leadOk(c, l.assigned_to));
      const created = (await fetchAll<{ source: string; assigned_to: string | null }>((a, b) =>
        supabase.from("leads").select("source, assigned_to").eq("workspace_id", c.ws).gte("created_at", startTs(c.from)).lte("created_at", endTs(c.to)).range(a, b),
      )).filter((l) => leadOk(c, l.assigned_to));
      const rows = won.map((l) => ({ ...leadRow(c, l), days: daysBetween(istDate(l.created_at), istDate(l.won_at)) }));
      const avg = rows.length ? Math.round(rows.reduce((s, r) => s + Number(r.days), 0) / rows.length) : 0;
      const bySource = [...new Set(created.map((x) => x.source))].map((s) => `${s} ${pct(won.filter((w) => w.source === s && istDate(w.created_at) >= c.from).length, created.filter((x) => x.source === s).length)}`);
      return {
        tiles: [
          { label: "Won", value: String(won.length) },
          { label: "Won value", value: inr0(won.reduce((s, l) => s + Number(l.value ?? 0), 0)) },
          { label: "Leads created", value: String(created.length) },
          { label: "Average days to win", value: String(avg) },
        ],
        cols: [{ key: "name", label: "Lead" }, { key: "won_on", label: "Won" }, { key: "source", label: "Source" }, { key: "staff", label: "Staff" }, { key: "days", label: "Days", num: true }, { key: "value", label: "Value", money: true }],
        rows,
        groups: [g("source", "Source", (r) => String(r.source)), g("staff", "Staff", (r) => String(r.staff)), g("campaign", "Campaign", (r) => String(r.campaign)), byMonth("won_on")],
        sum: ["value"],
        note: bySource.length ? `Of leads created in these dates, share won by source: ${bySource.join(", ")}.` : undefined,
      };
    },
  },
  {
    id: "lost",
    title: "Lost lead report",
    section: "Leads",
    dateUsed: "Lost date",
    async load(c) {
      const list = (await fetchAll<LeadRec>((a, b) =>
        supabase.from("leads").select(LEAD_COLS).eq("workspace_id", c.ws).eq("stage", "lost").gte("lost_at", startTs(c.from)).lte("lost_at", endTs(c.to)).range(a, b),
      )).filter((l) => leadOk(c, l.assigned_to));
      const rows = list.map((l) => ({ ...leadRow(c, l), lost_reason: l.lost_reason || "No reason given" }));
      return {
        tiles: [
          { label: "Lost leads", value: String(list.length) },
          { label: "Lost value", value: inr0(list.reduce((s, l) => s + Number(l.value ?? 0), 0)) },
          { label: "Never contacted", value: String(list.filter((l) => !l.first_contacted_at).length) },
        ],
        cols: [{ key: "name", label: "Lead" }, { key: "lost_on", label: "Lost" }, { key: "lost_reason", label: "Reason" }, { key: "source", label: "Source" }, { key: "staff", label: "Staff" }, { key: "value", label: "Value", money: true }],
        rows,
        groups: [g("reason", "Reason", (r) => String(r.lost_reason)), g("source", "Source", (r) => String(r.source)), g("staff", "Staff", (r) => String(r.staff)), byMonth("lost_on")],
        sum: ["value"],
      };
    },
  },
  // ---------------------------------------------------------------- Sales
  {
    id: "quotes",
    title: "Quotation report",
    section: "Sales",
    dateUsed: "Estimate date",
    async load(c) {
      const list = (await fetchAll<{ id: string; number: string | null; doc_type: string; status: string; client_id: string | null; lead_id: string | null; issue_date: string; total: number; assigned_to: string | null; branch_id: string | null; title: string | null }>((a, b) =>
        supabase.from("quotes").select("id, number, doc_type, status, client_id, lead_id, issue_date, total, assigned_to, branch_id, title").eq("workspace_id", c.ws).gte("issue_date", c.from).lte("issue_date", c.to).order("issue_date").range(a, b),
      )).filter((q) => docOk(c, q.assigned_to, q.branch_id));
      const rows: Row[] = list.map((q) => ({
        number: q.number ?? "Draft", date: q.issue_date, type: q.doc_type === "proforma" ? "Pro forma" : q.doc_type === "proposal" ? "Proposal" : "Estimate",
        party: c.clientName(q.client_id) || q.title || "Lead", status: QSTATUS[q.status] ?? q.status, staff: c.name(q.assigned_to) || "–",
        branch: c.branchName(q.branch_id), total: Number(q.total), _link: `estimates?open=${q.id}`,
      }));
      const sent = list.filter((q) => q.status !== "draft");
      const acc = list.filter((q) => q.status === "accepted" || q.status === "converted");
      return {
        tiles: [
          { label: "Estimates", value: String(list.length) },
          { label: "Sent value", value: inr0(sent.reduce((s, q) => s + Number(q.total), 0)) },
          { label: "Accepted", value: `${acc.length} (${pct(acc.length, sent.length)})` },
          { label: "Pending", value: String(list.filter((q) => q.status === "sent").length) },
        ],
        cols: [{ key: "number", label: "Number" }, { key: "date", label: "Date" }, { key: "party", label: "For" }, { key: "status", label: "Status" }, { key: "staff", label: "Salesperson" }, { key: "total", label: "Total", money: true }],
        rows,
        groups: [g("status", "Status", (r) => String(r.status)), g("staff", "Salesperson", (r) => String(r.staff)), g("type", "Type", (r) => String(r.type)), g("branch", "Branch", (r) => String(r.branch)), byMonth("date")],
        sum: ["total"],
      };
    },
  },
  {
    id: "sales",
    title: "Sales report",
    section: "Sales",
    dateUsed: "Invoice date",
    async load(c) {
      const list = (await invoicesIn(c, { from: c.from, to: c.to })).filter((i) => i.status !== "draft" && i.status !== "cancelled");
      const rows: Row[] = list.map((i) => ({
        number: i.invoice_number, date: i.issue_date, kind: KIND[i.doc_kind ?? "tax_invoice"], customer: c.clientName(i.client_id),
        staff: c.name(i.assigned_to ?? i.created_by) || "–", branch: c.branchName(i.branch_id),
        taxable: sign(i) * Number(i.taxable_total ?? i.subtotal), tax: sign(i) * Number(i.tax_total), total: sign(i) * Number(i.total),
        _link: `invoices?open=${i.id}`,
      }));
      const net = rows.reduce((s, r) => s + Number(r.total), 0);
      const credits = list.filter((i) => i.doc_kind === "credit_note").reduce((s, i) => s + Number(i.total), 0);
      return {
        tiles: [
          { label: "Net sales", value: inr0(net) },
          { label: "Taxable value", value: inr0(rows.reduce((s, r) => s + Number(r.taxable), 0)) },
          { label: "GST", value: inr0(rows.reduce((s, r) => s + Number(r.tax), 0)) },
          { label: "Credit notes", value: inr0(credits) },
        ],
        cols: [{ key: "number", label: "Number" }, { key: "date", label: "Date" }, { key: "kind", label: "Type" }, { key: "customer", label: "Customer" }, { key: "staff", label: "Staff" }, { key: "taxable", label: "Taxable", money: true }, { key: "tax", label: "GST", money: true }, { key: "total", label: "Total", money: true }],
        rows,
        groups: [g("customer", "Customer", (r) => String(r.customer)), g("staff", "Staff", (r) => String(r.staff)), g("branch", "Branch", (r) => String(r.branch)), byDay("date"), byMonth("date"), g("kind", "Type", (r) => String(r.kind))],
        sum: ["total", "taxable", "tax"],
      };
    },
  },
  {
    id: "items",
    title: "Sales by item / service",
    section: "Sales",
    dateUsed: "Invoice date",
    async load(c) {
      const list = (await invoicesIn(c, { from: c.from, to: c.to })).filter((i) => i.status !== "draft" && i.status !== "cancelled");
      const byId = new Map(list.map((i) => [i.id, i]));
      const items = await inChunks<{ invoice_id: string; description: string; hsn_sac: string | null; quantity: number; unit: string | null; amount: number | null; tax_rate: number; catalog_item_id: string | null }>(
        [...byId.keys()],
        (ids) => supabase.from("invoice_items").select("invoice_id, description, hsn_sac, quantity, unit, amount, tax_rate, catalog_item_id").in("invoice_id", ids),
      );
      const cats = await inChunks<{ id: string; name: string; kind: string }>(
        [...new Set(items.map((i) => i.catalog_item_id).filter(Boolean) as string[])],
        (ids) => supabase.from("catalog_items").select("id, name, kind").in("id", ids),
      );
      const catMap = new Map(cats.map((x) => [x.id, x]));
      const rows: Row[] = items.map((it) => {
        const inv = byId.get(it.invoice_id)!;
        const cat = it.catalog_item_id ? catMap.get(it.catalog_item_id) : undefined;
        return {
          item: cat?.name ?? it.description.split("\n")[0].slice(0, 80), type: cat ? (cat.kind === "service" ? "Service" : "Product") : "Typed line",
          number: inv.invoice_number, date: inv.issue_date, customer: c.clientName(inv.client_id), hsn: it.hsn_sac ?? "",
          qty: sign(inv) * Number(it.quantity), amount: sign(inv) * Number(it.amount), _link: `invoices?open=${inv.id}`,
        };
      });
      return {
        tiles: [
          { label: "Lines", value: String(rows.length) },
          { label: "Value before GST", value: inr0(rows.reduce((s, r) => s + Number(r.amount), 0)) },
          { label: "Products / services", value: String(new Set(rows.map((r) => r.item)).size) },
        ],
        cols: [{ key: "item", label: "Item" }, { key: "number", label: "Invoice" }, { key: "date", label: "Date" }, { key: "customer", label: "Customer" }, { key: "qty", label: "Qty", num: true }, { key: "amount", label: "Before GST", money: true }],
        rows,
        groups: [g("item", "Item", (r) => String(r.item)), g("type", "Product or service", (r) => String(r.type)), g("hsn", "HSN/SAC", (r) => String(r.hsn)), g("customer", "Customer", (r) => String(r.customer)), byMonth("date")],
        sum: ["amount", "qty"],
        note: "Line values are before any old-style overall invoice discount.",
      };
    },
  },
  {
    id: "invoices",
    title: "Invoice report",
    section: "Sales",
    dateUsed: "Invoice date",
    async load(c) {
      const list = await invoicesIn(c, { from: c.from, to: c.to });
      const rows: Row[] = list.map((i) => ({
        number: i.invoice_number ?? "Draft", date: i.issue_date, due: i.due_date, kind: KIND[i.doc_kind ?? "tax_invoice"], customer: c.clientName(i.client_id),
        status: DSTATUS[i.display_status ?? ""] ?? i.display_status, total: Number(i.total), paid: Number(i.amount_paid) + Number(i.amount_credited ?? 0),
        balance: Number(i.balance_due ?? 0), _link: `invoices?open=${i.id}`,
      }));
      const cnt = (s: string) => rows.filter((r) => r.status === s).length;
      return {
        tiles: [
          { label: "Issued", value: String(rows.filter((r) => r.status !== "Draft" && r.status !== "Cancelled").length) },
          { label: "Unpaid / part paid", value: `${cnt("Unpaid")} / ${cnt("Part paid")}` },
          { label: "Overdue", value: String(cnt("Overdue")), tone: "text-red-600" },
          { label: "Cancelled", value: String(cnt("Cancelled")) },
        ],
        cols: [{ key: "number", label: "Number" }, { key: "date", label: "Date" }, { key: "due", label: "Due" }, { key: "customer", label: "Customer" }, { key: "status", label: "Status" }, { key: "total", label: "Total", money: true }, { key: "balance", label: "Balance", money: true }],
        rows,
        groups: [g("status", "Status", (r) => String(r.status)), g("kind", "Type", (r) => String(r.kind)), g("customer", "Customer", (r) => String(r.customer)), byMonth("date")],
        sum: ["total", "balance"],
      };
    },
  },
  {
    id: "recurring",
    title: "Recurring billing report",
    section: "Sales",
    dateUsed: "Next bill date",
    async load(c) {
      const list = (await fetchAll<{ id: string; title: string; client_id: string; amount: number; tax_rate: number; frequency: string; next_run_date: string; is_active: boolean; end_date: string | null; assigned_to: string | null }>((a, b) =>
        supabase.from("recurring_bills").select("id, title, client_id, amount, tax_rate, frequency, next_run_date, is_active, end_date, assigned_to").eq("workspace_id", c.ws).range(a, b),
      )).filter((r) => !c.staff || r.assigned_to === c.staff);
      const rows: Row[] = list.map((r) => {
        const status = !r.is_active ? "Paused / stopped" : r.end_date && r.end_date < c.today ? "Ended" : r.next_run_date < c.today ? "Missed" : r.next_run_date <= c.to && r.next_run_date >= c.from ? "Due in dates" : "Later";
        return { title: r.title, customer: c.clientName(r.client_id), frequency: r.frequency.replace("_", " "), next: r.next_run_date, status, amount: round2(Number(r.amount) * (1 + Number(r.tax_rate) / 100)), _link: "recurring" };
      });
      const due = rows.filter((r) => r.status === "Due in dates");
      return {
        tiles: [
          { label: "Active plans", value: String(list.filter((r) => r.is_active).length) },
          { label: "Due in these dates", value: `${due.length} · ${inr0(due.reduce((s, r) => s + Number(r.amount), 0))}` },
          { label: "Missed", value: String(rows.filter((r) => r.status === "Missed").length), tone: "text-red-600" },
          { label: "Paused or ended", value: String(rows.filter((r) => r.status === "Paused / stopped" || r.status === "Ended").length) },
        ],
        cols: [{ key: "title", label: "Plan" }, { key: "customer", label: "Customer" }, { key: "frequency", label: "Every" }, { key: "next", label: "Next bill" }, { key: "status", label: "Status" }, { key: "amount", label: "Amount with GST", money: true }],
        rows,
        groups: [g("status", "Status", (r) => String(r.status)), g("customer", "Customer", (r) => String(r.customer)), g("frequency", "Frequency", (r) => String(r.frequency)), byMonth("next")],
        sum: ["amount"],
      };
    },
  },
  // ---------------------------------------------------------------- Money
  {
    id: "collections",
    title: "Collection report",
    section: "Money",
    dateUsed: "Payment date",
    async load(c) {
      const list = (await moneyIn(c, c.from, c.to)).filter((m) => m.kind === "receipt");
      const rows: Row[] = list.map((m) => ({
        number: m.number ?? "Payment", date: m.date, customer: c.clientName(m.client_id), mode: MODE_LABEL[m.method], staff: c.name(m.staff) || "–",
        branch: c.branchName(m.branch), ref: m.ref ?? "", amount: m.amount, _link: "payments",
      }));
      const total = rows.reduce((s, r) => s + Number(r.amount), 0);
      const cash = list.filter((m) => m.method === "cash").reduce((s, m) => s + m.amount, 0);
      return {
        tiles: [
          { label: "Collected", value: inr0(total) },
          { label: "Cash", value: inr0(cash) },
          { label: "Bank / UPI / card", value: inr0(total - cash) },
          { label: "Payments", value: String(rows.length) },
        ],
        cols: [{ key: "number", label: "Receipt" }, { key: "date", label: "Date" }, { key: "customer", label: "Customer" }, { key: "mode", label: "Mode" }, { key: "staff", label: "Recorded by" }, { key: "amount", label: "Amount", money: true }],
        rows,
        groups: [byDay("date"), g("customer", "Customer", (r) => String(r.customer)), g("mode", "Mode", (r) => String(r.mode)), g("staff", "Staff", (r) => String(r.staff)), g("branch", "Branch", (r) => String(r.branch)), byMonth("date")],
        sum: ["amount"],
      };
    },
  },
  {
    id: "outstanding",
    title: "Outstanding report",
    section: "Money",
    dateUsed: "Due date, aged as of today",
    noDates: true,
    async load(c) {
      const list = await invoicesIn(c, { open: true });
      const bucket = (late: number) => (late <= 0 ? "Not due yet" : late <= 30 ? "1–30 days" : late <= 60 ? "31–60 days" : late <= 90 ? "61–90 days" : "90+ days");
      const rows: Row[] = list.map((i) => {
        const late = daysBetween(i.due_date, c.today);
        return { number: i.invoice_number, customer: c.clientName(i.client_id), date: i.issue_date, due: i.due_date, late: Math.max(0, late), age: bucket(late), staff: c.name(i.assigned_to ?? i.created_by) || "–", branch: c.branchName(i.branch_id), balance: Number(i.balance_due ?? 0), _link: `invoices?open=${i.id}` };
      });
      const sumOf = (b: string) => inr0(rows.filter((r) => r.age === b).reduce((s, r) => s + Number(r.balance), 0));
      return {
        tiles: [
          { label: "Total outstanding", value: inr0(rows.reduce((s, r) => s + Number(r.balance), 0)) },
          { label: "Not due yet", value: sumOf("Not due yet") },
          { label: "1–60 days late", value: inr0(rows.filter((r) => r.age === "1–30 days" || r.age === "31–60 days").reduce((s, r) => s + Number(r.balance), 0)) },
          { label: "Over 60 days late", value: inr0(rows.filter((r) => r.age === "61–90 days" || r.age === "90+ days").reduce((s, r) => s + Number(r.balance), 0)), tone: "text-red-600" },
        ],
        cols: [{ key: "number", label: "Invoice" }, { key: "customer", label: "Customer" }, { key: "due", label: "Due" }, { key: "late", label: "Days late", num: true }, { key: "age", label: "Age" }, { key: "balance", label: "Balance", money: true }],
        rows,
        groups: [g("customer", "Customer", (r) => String(r.customer)), g("age", "Age", (r) => String(r.age), "label"), g("staff", "Staff", (r) => String(r.staff)), g("branch", "Branch", (r) => String(r.branch))],
        sum: ["balance"],
        note: "Client advances and opening balances are on Payments › Customer balances.",
      };
    },
  },
  {
    id: "cashflow",
    title: "Cash flow report",
    section: "Money",
    dateUsed: "Payment, refund and expense date",
    async load(c) {
      const [list, exp] = await Promise.all([moneyIn(c, c.from, c.to), expensesIn(c, c.from, c.to)]);
      const rows: Row[] = [
        ...list.map((m) => ({
          date: m.date, number: m.number ?? "Payment", what: m.kind === "refund" ? "Refund to client" : "Received from client", customer: c.clientName(m.client_id),
          mode: MODE_LABEL[m.method], money_in: m.kind === "refund" ? 0 : m.amount, money_out: m.kind === "refund" ? m.amount : 0, net: m.kind === "refund" ? -m.amount : m.amount, _link: "payments",
        })),
        ...exp.map((e) => ({
          date: e.expense_date, number: "Expense", what: `Expense: ${e.category}`, customer: e.vendor ?? "",
          mode: MODE_LABEL[e.method], money_in: 0, money_out: Number(e.amount), net: -Number(e.amount), _link: `expenses?open=${e.id}`,
        })),
      ].sort((a, b) => String(a.date).localeCompare(String(b.date)));
      const inn = rows.reduce((s, r) => s + Number(r.money_in), 0);
      const out = rows.reduce((s, r) => s + Number(r.money_out), 0);
      return {
        tiles: [{ label: "Money in", value: inr0(inn) }, { label: "Money out", value: inr0(out) }, { label: "Net", value: inr0(inn - out) }],
        cols: [{ key: "date", label: "Date" }, { key: "number", label: "Number" }, { key: "what", label: "Entry" }, { key: "customer", label: "Customer / vendor" }, { key: "mode", label: "Mode" }, { key: "money_in", label: "In", money: true }, { key: "money_out", label: "Out", money: true }],
        rows,
        groups: [byDay("date"), byMonth("date"), g("mode", "Mode", (r) => String(r.mode)), g("what", "Entry", (r) => String(r.what))],
        sum: ["net", "money_in", "money_out"],
        note: "Money out = refunds to clients plus approved expenses (by expense date).",
      };
    },
  },
  {
    id: "expenses",
    title: "Expense report",
    section: "Money",
    dateUsed: "Expense date (approved only)",
    async load(c) {
      const list = (await expensesIn(c, c.from, c.to)).filter((e) => !c.staff || e.submitted_by === c.staff);
      const rows: Row[] = list.map((e) => ({
        date: e.expense_date, category: e.category, vendor: e.vendor ?? "–", note: e.description ?? "", mode: MODE_LABEL[e.method], branch: c.branchName(e.branch_id),
        staff: c.name(e.submitted_by) || "–", gst: Number(e.tax_amount), amount: Number(e.amount), _link: `expenses?open=${e.id}`,
      }));
      const total = rows.reduce((s, r) => s + Number(r.amount), 0);
      const top = Object.entries(rows.reduce<Record<string, number>>((m, r) => ((m[String(r.category)] = (m[String(r.category)] ?? 0) + Number(r.amount)), m), {})).sort((a, b) => b[1] - a[1])[0];
      return {
        tiles: [
          { label: "Spent", value: inr0(total) },
          { label: "GST paid", value: inr0(rows.reduce((s, r) => s + Number(r.gst), 0)) },
          { label: "Biggest category", value: top ? `${top[0]} (${inr0(top[1])})` : "–" },
          { label: "Expenses", value: String(rows.length) },
        ],
        cols: [{ key: "date", label: "Date" }, { key: "category", label: "Category" }, { key: "vendor", label: "Vendor" }, { key: "mode", label: "Mode" }, { key: "staff", label: "By" }, { key: "gst", label: "GST", money: true }, { key: "amount", label: "Amount", money: true }],
        rows,
        groups: [g("category", "Category", (r) => String(r.category), "value"), g("vendor", "Vendor", (r) => String(r.vendor), "value"), g("branch", "Branch", (r) => String(r.branch)), g("mode", "Mode", (r) => String(r.mode)), g("staff", "Staff", (r) => String(r.staff)), byMonth("date"), byDay("date")],
        sum: ["amount", "gst"],
      };
    },
  },
  {
    id: "gst",
    title: "GST summary",
    section: "Money",
    dateUsed: "Invoice and note date",
    async load(c) {
      const list = (await invoicesIn(c, { from: c.from, to: c.to })).filter((i) => i.status !== "draft" && i.status !== "cancelled");
      const rows: Row[] = list.map((i) => ({
        number: i.invoice_number, date: i.issue_date, kind: KIND[i.doc_kind ?? "tax_invoice"], customer: c.clientName(i.client_id),
        state: i.supply_state ? `${i.supply_state} ${i.place_of_supply ?? ""}`.trim() : i.place_of_supply || "Not set",
        taxable: sign(i) * Number(i.taxable_total ?? i.subtotal), cgst: sign(i) * Number(i.cgst_total ?? 0), sgst: sign(i) * Number(i.sgst_total ?? 0),
        igst: sign(i) * Number(i.igst_total ?? 0), total: sign(i) * Number(i.total), _link: `invoices?open=${i.id}`,
      }));
      const s = (k: string) => inr0(rows.reduce((t, r) => t + Number(r[k]), 0));
      return {
        tiles: [{ label: "Taxable value", value: s("taxable") }, { label: "CGST", value: s("cgst") }, { label: "SGST", value: s("sgst") }, { label: "IGST", value: s("igst") }],
        cols: [{ key: "number", label: "Number" }, { key: "date", label: "Date" }, { key: "kind", label: "Type" }, { key: "customer", label: "Customer" }, { key: "taxable", label: "Taxable", money: true }, { key: "cgst", label: "CGST", money: true }, { key: "sgst", label: "SGST", money: true }, { key: "igst", label: "IGST", money: true }],
        rows,
        groups: [byMonth("date"), g("kind", "Type", (r) => String(r.kind)), g("state", "Place of supply", (r) => String(r.state)), g("customer", "Customer", (r) => String(r.customer))],
        sum: ["taxable", "cgst", "sgst", "igst", "total"],
        note: "Credit notes are shown as minus. Invoices made before the GST update may have no CGST/SGST/IGST split.",
      };
    },
  },
  // ---------------------------------------------------------------- Team
  {
    id: "staff",
    title: "Staff performance",
    section: "Team",
    dateUsed: "Each figure by its own date",
    async load(c) {
      const [leads, acts, inv, money] = await Promise.all([
        fetchAll<LeadRec>((a, b) => supabase.from("leads").select(LEAD_COLS).eq("workspace_id", c.ws).or(`and(created_at.gte.${startTs(c.from)},created_at.lte.${endTs(c.to)}),and(won_at.gte.${startTs(c.from)},won_at.lte.${endTs(c.to)})`).range(a, b)),
        fetchAll<{ created_by: string | null }>((a, b) => supabase.from("lead_activities").select("created_by").eq("workspace_id", c.ws).in("kind", ["call", "whatsapp", "meeting", "remark"]).gte("created_at", startTs(c.from)).lte("created_at", endTs(c.to)).range(a, b)),
        invoicesIn({ ...c, staff: "" }, { from: c.from, to: c.to }),
        moneyIn({ ...c, staff: "" }, c.from, c.to),
      ]);
      const people = [...c.memberBranch.keys()].filter((p) => !c.staff || p === c.staff).filter((p) => !c.branch || c.memberBranch.get(p) === c.branch);
      const inRange = (ts: string | null) => !!ts && istDate(ts) >= c.from && istDate(ts) <= c.to;
      const rows: Row[] = people.map((p) => {
        const mine = leads.filter((l) => l.assigned_to === p);
        const created = mine.filter((l) => inRange(l.created_at));
        const won = mine.filter((l) => inRange(l.won_at));
        const sales = inv.filter((i) => i.status !== "draft" && i.status !== "cancelled" && (i.assigned_to ?? i.created_by) === p).reduce((s, i) => s + sign(i) * Number(i.total), 0);
        const coll = money.filter((m) => m.kind === "receipt" && m.staff === p).reduce((s, m) => s + m.amount, 0);
        return {
          staff: c.name(p) || "Member", leads: created.length, contacted: created.filter((l) => l.first_contacted_at).length, followups: acts.filter((x) => x.created_by === p).length,
          won: won.length, rate: pct(won.length, created.length), sales: round2(sales), collected: round2(coll), _link: "",
        };
      });
      return {
        tiles: [
          { label: "Leads given", value: String(rows.reduce((s, r) => s + Number(r.leads), 0)) },
          { label: "Won", value: String(rows.reduce((s, r) => s + Number(r.won), 0)) },
          { label: "Sales", value: inr0(rows.reduce((s, r) => s + Number(r.sales), 0)) },
          { label: "Collected", value: inr0(rows.reduce((s, r) => s + Number(r.collected), 0)) },
        ],
        cols: [{ key: "staff", label: "Person" }, { key: "leads", label: "New leads", num: true }, { key: "contacted", label: "Contacted", num: true }, { key: "followups", label: "Calls & remarks", num: true }, { key: "won", label: "Won", num: true }, { key: "rate", label: "Win rate" }, { key: "sales", label: "Sales", money: true }, { key: "collected", label: "Collected", money: true }],
        rows,
        groups: [],
        sum: [],
        note: "New leads by created date, won by won date, sales by invoice date (invoice's person, else who made it), collected by who recorded the payment.",
      };
    },
  },
  {
    id: "branches",
    title: "Branch report",
    section: "Team",
    dateUsed: "Each figure by its own date",
    async load(c) {
      const [{ data: branches }, leads, inv, money, open, exp] = await Promise.all([
        supabase.from("branches").select("id, name").eq("workspace_id", c.ws).order("name"),
        fetchAll<{ assigned_to: string | null }>((a, b) => supabase.from("leads").select("assigned_to").eq("workspace_id", c.ws).gte("created_at", startTs(c.from)).lte("created_at", endTs(c.to)).range(a, b)),
        invoicesIn({ ...c, branch: "" }, { from: c.from, to: c.to }),
        moneyIn({ ...c, branch: "" }, c.from, c.to),
        invoicesIn({ ...c, branch: "" }, { open: true }),
        expensesIn({ ...c, branch: "" }, c.from, c.to),
      ]);
      const list = [...(branches ?? []).map((b) => ({ id: b.id as string | null, name: b.name })), { id: null, name: "No branch" }].filter((b) => !c.branch || b.id === c.branch);
      const rows: Row[] = list.map((b) => ({
        branch: b.name,
        leads: leads.filter((l) => (l.assigned_to ? c.memberBranch.get(l.assigned_to) ?? null : null) === b.id).length,
        sales: round2(inv.filter((i) => i.status !== "draft" && i.status !== "cancelled" && i.branch_id === b.id).reduce((s, i) => s + sign(i) * Number(i.total), 0)),
        collected: round2(money.filter((m) => m.branch === b.id).reduce((s, m) => s + (m.kind === "refund" ? -1 : 1) * m.amount, 0)),
        outstanding: round2(open.filter((i) => i.branch_id === b.id).reduce((s, i) => s + Number(i.balance_due ?? 0), 0)),
        expenses: round2(exp.filter((e) => e.branch_id === b.id).reduce((s, e) => s + Number(e.amount), 0)),
      }));
      return {
        tiles: [
          { label: "Branches", value: String((branches ?? []).length) },
          { label: "Sales", value: inr0(rows.reduce((s, r) => s + Number(r.sales), 0)) },
          { label: "Collected", value: inr0(rows.reduce((s, r) => s + Number(r.collected), 0)) },
          { label: "Expenses", value: inr0(rows.reduce((s, r) => s + Number(r.expenses), 0)) },
          { label: "Outstanding now", value: inr0(rows.reduce((s, r) => s + Number(r.outstanding), 0)) },
        ],
        cols: [{ key: "branch", label: "Branch" }, { key: "leads", label: "New leads", num: true }, { key: "sales", label: "Sales", money: true }, { key: "collected", label: "Collected", money: true }, { key: "expenses", label: "Expenses", money: true }, { key: "outstanding", label: "Outstanding", money: true }],
        rows: rows.filter((r) => r.branch !== "No branch" || Number(r.leads) || Number(r.sales) || Number(r.collected) || Number(r.outstanding) || Number(r.expenses)),
        groups: [],
        sum: [],
        note: "Leads count under the branch of the person they are assigned to. Expenses are approved ones by expense date.",
      };
    },
  },
];
