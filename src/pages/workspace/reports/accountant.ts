// Phase 9: files for the accountant (sales register, purchase register,
// GSTR-1 workbook, Tally XML). Everything is built in the browser from data
// the owner can already read.
import { MODE_LABEL, type PaymentMode } from "../../../lib/format";
import { validGstin, type GstState } from "../../../lib/gst";
import { fetchAll, inChunks, round2, supabase } from "./engine";

// GSTR-1 Table 5 (B2C large): inter-state invoices to unregistered buyers above
// this value are reported one by one (₹1 lakh from August 2024).
export const B2CL_LIMIT = 100000;

export type Cell = string | number | null;
export type Sheet = { name: string; head: string[]; rows: Cell[][] };

type Inv = {
  id: string; invoice_number: string | null; issue_date: string; client_id: string; doc_kind: string; status: string;
  total: number; taxable_total: number; tax_total: number; cgst_total: number; sgst_total: number; igst_total: number; round_off_amount: number;
  discount_amount: number; supply_state: string | null; reverse_charge: boolean; original_invoice_id: string | null; branch_id: string | null; note_reason: string | null;
};
type Item = { invoice_id: string; description: string; hsn_sac: string | null; unit: string | null; quantity: number; amount: number | null; tax_rate: number };
type Client = { id: string; company_name: string; gstin: string | null };
type Branch = { id: string; name: string; state_code: string | null; gstin: string | null };

export type Ledgers = {
  sales: string; cgst: string; sgst: string; igst: string; round: string; cash: string; bank: string; inputGst: string; debtors: string; expenses: string;
};
export const DEFAULT_LEDGERS: Ledgers = {
  sales: "Sales", cgst: "Output CGST", sgst: "Output SGST", igst: "Output IGST", round: "Round Off",
  cash: "Cash", bank: "Bank Account", inputGst: "Input GST", debtors: "Sundry Debtors", expenses: "Indirect Expenses",
};
export const LEDGER_LABELS: [keyof Ledgers, string][] = [
  ["sales", "Sales ledger"], ["cgst", "CGST collected"], ["sgst", "SGST collected"], ["igst", "IGST collected"], ["round", "Round off"],
  ["cash", "Cash in hand"], ["bank", "Bank (UPI, card, cheque, transfer)"], ["inputGst", "GST paid on expenses"],
  ["debtors", "Customers group"], ["expenses", "Expenses group"],
];

export type Data = {
  from: string; to: string; home: string | null; gstin: string; company: string; states: GstState[];
  invoices: Inv[]; cancelled: Inv[]; items: Map<string, Item[]>; originals: Map<string, Inv>; clients: Map<string, Client>; branches: Map<string, Branch>;
  receipts: { date: string; number: string | null; client_id: string; method: PaymentMode; amount: number; kind: string; ref: string | null }[];
  expenses: { expense_date: string; category: string; vendor: string | null; vendor_gstin: string | null; description: string | null; amount: number; tax_amount: number; method: PaymentMode; reference_no: string | null; branch_id: string | null }[];
};

const INV = "id, invoice_number, issue_date, client_id, doc_kind, status, total, taxable_total, tax_total, cgst_total, sgst_total, igst_total, round_off_amount, discount_amount, supply_state, reverse_charge, original_invoice_id, branch_id, note_reason";

// gstin = "" means every invoice; otherwise only those raised under that GSTIN
// (a branch with its own GSTIN files its own return).
export async function loadData(ws: string, from: string, to: string, gstin: string, states: GstState[]): Promise<Data> {
  const [{ data: set }, { data: br }, cl] = await Promise.all([
    supabase.from("workspace_settings").select("gstin, state_code, company_name, legal_name").eq("workspace_id", ws).maybeSingle(),
    supabase.from("branches").select("id, name, state_code, gstin").eq("workspace_id", ws),
    fetchAll<Client>((a, b) => supabase.from("clients").select("id, company_name, gstin").eq("workspace_id", ws).range(a, b)),
  ]);
  const branches = new Map((br ?? []).map((b) => [b.id, b as Branch]));
  const mainGstin = (set?.gstin ?? "").toUpperCase();
  const gstinOf = (b: string | null) => ((b && branches.get(b)?.gstin) || mainGstin).toUpperCase();
  const all = await fetchAll<Inv>((a, b) =>
    supabase.from("invoices").select(INV).eq("workspace_id", ws).neq("status", "draft").gte("issue_date", from).lte("issue_date", to).order("issue_date").order("invoice_number").range(a, b) as unknown as PromiseLike<{ data: Inv[] | null; error: { message: string } | null }>,
  );
  const mine = all.filter((i) => !gstin || gstinOf(i.branch_id) === gstin);
  const invoices = mine.filter((i) => i.status !== "cancelled");
  const cancelled = mine.filter((i) => i.status === "cancelled");
  const itemList = await inChunks<Item>(invoices.map((i) => i.id), (ids) =>
    supabase.from("invoice_items").select("invoice_id, description, hsn_sac, unit, quantity, amount, tax_rate").in("invoice_id", ids).order("position"),
  );
  const items = new Map<string, Item[]>();
  for (const it of itemList) items.set(it.invoice_id, [...(items.get(it.invoice_id) ?? []), it]);
  const known = new Map(all.map((i) => [i.id, i]));
  const missing = [...new Set(invoices.map((i) => i.original_invoice_id).filter((x): x is string => !!x && !known.has(x)))];
  const orig = await inChunks<Inv>(missing, (ids) => supabase.from("invoices").select(INV).in("id", ids) as unknown as PromiseLike<{ data: Inv[] | null; error: { message: string } | null }>);
  for (const o of orig) known.set(o.id, o);
  const branchOk = (b: string | null) => !gstin || gstinOf(b) === gstin;
  const rec = await fetchAll<{ received_on: string; number: string | null; client_id: string; method: PaymentMode; amount: number; kind: string; reference_no: string | null; branch_id: string | null }>((a, b) =>
    supabase.from("receipts").select("received_on, number, client_id, method, amount, kind, reference_no, branch_id").eq("workspace_id", ws).gte("received_on", from).lte("received_on", to).order("received_on").range(a, b),
  );
  const leg = await fetchAll<{ paid_on: string; method: PaymentMode; amount: number; reference_no: string | null; invoices: unknown }>((a, b) =>
    supabase.from("invoice_payments").select("paid_on, method, amount, reference_no, invoices!inner(client_id, branch_id, invoice_number, status)").eq("workspace_id", ws).is("receipt_id", null).neq("invoices.status", "cancelled").gte("paid_on", from).lte("paid_on", to).order("paid_on").range(a, b),
  );
  const exp = await fetchAll<Data["expenses"][number]>((a, b) =>
    supabase.from("expenses").select("expense_date, category, vendor, vendor_gstin, description, amount, tax_amount, method, reference_no, branch_id").eq("workspace_id", ws).eq("status", "approved").gte("expense_date", from).lte("expense_date", to).order("expense_date").range(a, b),
  );
  const home = (gstin && /^\d{2}/.test(gstin) ? gstin.slice(0, 2) : null) ?? set?.state_code ?? null;
  return {
    from, to, home, gstin: gstin || mainGstin, company: set?.legal_name || set?.company_name || "", states,
    invoices, cancelled, items, originals: known, clients: new Map(cl.map((c) => [c.id, c])), branches,
    receipts: [
      ...rec.filter((r) => branchOk(r.branch_id)).map((r) => ({ date: r.received_on, number: r.number, client_id: r.client_id, method: r.method, amount: Number(r.amount), kind: r.kind, ref: r.reference_no })),
      ...leg.flatMap((p) => {
        const inv = p.invoices as { client_id: string; branch_id: string | null; invoice_number: string | null };
        return branchOk(inv.branch_id) ? [{ date: p.paid_on, number: inv.invoice_number ? `Paid ${inv.invoice_number}` : null, client_id: inv.client_id, method: p.method, amount: Number(p.amount), kind: "receipt", ref: p.reference_no }] : [];
      }),
    ].sort((a, b) => a.date.localeCompare(b.date)),
    expenses: exp.filter((e) => branchOk(e.branch_id)),
  };
}

// ---------------------------------------------------------------- helpers
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const gstDate = (iso: string) => `${iso.slice(8, 10)}-${MON[Number(iso.slice(5, 7)) - 1]}-${iso.slice(0, 4)}`;
const KIND: Record<string, string> = { tax_invoice: "Tax invoice", bill_of_supply: "Bill of supply", credit_note: "Credit note", debit_note: "Debit note" };

function homeOf(d: Data, i: Inv) {
  return (i.branch_id && d.branches.get(i.branch_id)?.state_code) || d.home;
}
// Place of supply: the invoice's state, else the company's own state.
function pos(d: Data, i: Inv) {
  return i.supply_state || homeOf(d, i) || "";
}
function posLabel(d: Data, code: string) {
  const n = d.states.find((s) => s.code === code)?.name;
  return code ? `${code}-${n ?? ""}` : "";
}
function isInter(d: Data, i: Inv) {
  if (Number(i.igst_total) > 0) return true;
  if (Number(i.cgst_total) > 0 || Number(i.sgst_total) > 0) return false;
  const h = homeOf(d, i);
  return !!i.supply_state && !!h && i.supply_state !== h;
}
function buyerGstin(d: Data, i: Inv) {
  const g = (d.clients.get(i.client_id)?.gstin ?? "").trim().toUpperCase();
  return validGstin(g) ? g : "";
}
const sgn = (i: Inv) => (i.doc_kind === "credit_note" ? -1 : 1);

type RateRow = { rate: number; taxable: number; tax: number; igst: number; cgst: number; sgst: number };
// Line taxes as the invoice totals work them out: tax per line, rounded.
function byRate(d: Data, i: Inv): RateRow[] {
  const inter = isInter(d, i);
  const m = new Map<number, { taxable: number; tax: number }>();
  for (const it of d.items.get(i.id) ?? []) {
    const r = i.doc_kind === "bill_of_supply" ? 0 : Number(it.tax_rate);
    const e = m.get(r) ?? { taxable: 0, tax: 0 };
    e.taxable = round2(e.taxable + Number(it.amount));
    e.tax = round2(e.tax + (r ? round2((Number(it.amount) * r) / 100) : 0));
    m.set(r, e);
  }
  return [...m.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([rate, e]) => {
      const half = Math.floor((e.tax * 100) / 2) / 100;
      return { rate, taxable: e.taxable, tax: e.tax, igst: inter ? e.tax : 0, cgst: inter ? 0 : half, sgst: inter ? 0 : round2(e.tax - half) };
    });
}

// ---------------------------------------------------------------- checks
export function checks(d: Data) {
  const out: { what: string; number: string }[] = [];
  if (!validGstin(d.gstin)) out.push({ what: "Your company GSTIN is missing or not valid (Settings › Business details).", number: "" });
  for (const i of d.invoices) {
    const n = i.invoice_number ?? "(no number)";
    const raw = (d.clients.get(i.client_id)?.gstin ?? "").trim();
    if (raw && !validGstin(raw.toUpperCase())) out.push({ what: `Customer GSTIN "${raw}" is not valid, so it is treated as an unregistered buyer (B2C).`, number: n });
    const g = buyerGstin(d, i);
    if (g && i.supply_state && g.slice(0, 2) !== i.supply_state) out.push({ what: `Place of supply ${i.supply_state} differs from the buyer's GSTIN state ${g.slice(0, 2)}. Check it's right.`, number: n });
    if (!i.supply_state && i.doc_kind !== "bill_of_supply") out.push({ what: "No place of supply on the invoice; your own state is assumed.", number: n });
    const its = d.items.get(i.id) ?? [];
    if (its.some((x) => !x.hsn_sac?.trim())) out.push({ what: "Some lines have no HSN/SAC code; they appear without a code in the HSN summary.", number: n });
    if (Number(i.discount_amount) > 0) out.push({ what: "Old-style discount after GST: the taxable value is before that discount. Check with your accountant.", number: n });
    if ((i.doc_kind === "credit_note" || i.doc_kind === "debit_note") && !i.original_invoice_id) out.push({ what: "Note is not linked to an invoice; the original invoice number column is left blank.", number: n });
  }
  return out;
}

// ---------------------------------------------------------------- registers
export function salesRegister(d: Data): Sheet {
  const rows: Cell[][] = [];
  for (const i of d.invoices) {
    const s = sgn(i);
    const c = d.clients.get(i.client_id);
    const rr = byRate(d, i);
    const orig = i.original_invoice_id ? d.originals.get(i.original_invoice_id) : undefined;
    rr.forEach((r, k) =>
      rows.push([
        i.issue_date, i.invoice_number ?? "", KIND[i.doc_kind] ?? i.doc_kind, c?.company_name ?? "", buyerGstin(d, i), posLabel(d, pos(d, i)),
        orig?.invoice_number ?? "", r.rate, s * r.taxable, s * r.cgst, s * r.sgst, s * r.igst,
        k === 0 ? s * Number(i.round_off_amount) : 0, k === 0 ? s * -Number(i.discount_amount) : 0, k === 0 ? s * Number(i.total) : null,
      ]),
    );
    if (!rr.length) rows.push([i.issue_date, i.invoice_number ?? "", KIND[i.doc_kind] ?? i.doc_kind, c?.company_name ?? "", buyerGstin(d, i), posLabel(d, pos(d, i)), orig?.invoice_number ?? "", 0, 0, 0, 0, 0, 0, 0, s * Number(i.total)]);
  }
  return {
    name: "Sales register",
    head: ["Date", "Number", "Type", "Customer", "Customer GSTIN", "Place of supply", "Against invoice", "GST rate %", "Taxable value", "CGST", "SGST", "IGST", "Round off", "Discount after GST", "Invoice total"],
    rows,
  };
}

export function purchaseRegister(d: Data): Sheet {
  return {
    name: "Purchase register",
    head: ["Date", "Vendor", "Vendor GSTIN", "Bill / reference no.", "Category", "Description", "Branch", "Paid by", "Before GST", "GST", "Total"],
    rows: d.expenses.map((e) => [
      e.expense_date, e.vendor ?? "", (e.vendor_gstin ?? "").toUpperCase(), e.reference_no ?? "", e.category, e.description ?? "",
      (e.branch_id && d.branches.get(e.branch_id)?.name) || "", MODE_LABEL[e.method] ?? e.method,
      round2(Number(e.amount) - Number(e.tax_amount)), Number(e.tax_amount), Number(e.amount),
    ]),
  };
}

export function receiptRegister(d: Data): Sheet {
  return {
    name: "Receipts",
    head: ["Date", "Number", "Customer", "Type", "Mode", "Reference", "Amount"],
    rows: d.receipts.map((r) => [r.date, r.number ?? "", d.clients.get(r.client_id)?.company_name ?? "", r.kind === "refund" ? "Refund" : "Receipt", MODE_LABEL[r.method] ?? r.method, r.ref ?? "", r.kind === "refund" ? -r.amount : r.amount]),
  };
}

// ---------------------------------------------------------------- GSTR-1
// Sheet names and columns follow the GST offline tool's import template.
export function gstr1(d: Data): { sheets: Sheet[]; summary: { section: string; count: number; taxable: number; tax: number }[] } {
  const b2b: Cell[][] = [], b2cl: Cell[][] = [], cdnr: Cell[][] = [], cdnur: Cell[][] = [];
  const b2cs = new Map<string, { pos: string; rate: number; taxable: number }>();
  const exemp = new Map<string, { nil: number; exempt: number }>();
  const hsn = { b2b: new Map<string, Cell[]>(), b2c: new Map<string, Cell[]>() };
  const sum = new Map<string, { count: Set<string>; taxable: number; tax: number }>();
  const add = (sec: string, id: string, taxable: number, tax: number) => {
    const e = sum.get(sec) ?? { count: new Set(), taxable: 0, tax: 0 };
    e.count.add(id);
    e.taxable = round2(e.taxable + taxable);
    e.tax = round2(e.tax + tax);
    sum.set(sec, e);
  };
  for (const i of d.invoices) {
    const s = sgn(i);
    const g = buyerGstin(d, i);
    const inter = isInter(d, i);
    const p = pos(d, i);
    const pl = posLabel(d, p);
    const name = d.clients.get(i.client_id)?.company_name ?? "";
    const num = i.invoice_number ?? "";
    const value = Number(i.total);
    const rc = i.reverse_charge ? "Y" : "N";
    const rr = byRate(d, i);
    const orig = i.original_invoice_id ? d.originals.get(i.original_invoice_id) : undefined;
    const large = inter && !g && (i.doc_kind === "credit_note" ? Number(orig?.total ?? value) : value) > B2CL_LIMIT;
    // Nil rated / exempt lines go to the nil-rated table, not the invoice tables.
    for (const r of rr.filter((x) => x.rate === 0)) {
      const key = `${inter ? "Inter" : "Intra"}-State supplies to ${g ? "registered" : "unregistered"} persons`;
      const e = exemp.get(key) ?? { nil: 0, exempt: 0 };
      if (i.doc_kind === "bill_of_supply") e.exempt = round2(e.exempt + s * r.taxable);
      else e.nil = round2(e.nil + s * r.taxable);
      exemp.set(key, e);
      add("Nil rated / exempt (8)", i.id, s * r.taxable, 0);
    }
    for (const r of rr.filter((x) => x.rate > 0)) {
      if (i.doc_kind === "tax_invoice") {
        if (g) {
          b2b.push([g, name, num, gstDate(i.issue_date), value, pl, rc, null, "Regular B2B", null, r.rate, r.taxable, 0]);
          add("B2B invoices (4)", i.id, r.taxable, r.tax);
        } else if (large) {
          b2cl.push([num, gstDate(i.issue_date), value, pl, null, r.rate, r.taxable, 0, null]);
          add("B2C large (5)", i.id, r.taxable, r.tax);
        } else {
          const k = `${p}|${r.rate}`;
          const e = b2cs.get(k) ?? { pos: pl, rate: r.rate, taxable: 0 };
          e.taxable = round2(e.taxable + r.taxable);
          b2cs.set(k, e);
          add("B2C small (7)", i.id, r.taxable, r.tax);
        }
      } else if (i.doc_kind === "credit_note" || i.doc_kind === "debit_note") {
        const t = i.doc_kind === "credit_note" ? "C" : "D";
        if (g) {
          cdnr.push([g, name, num, gstDate(i.issue_date), t, pl, rc, "Regular B2B", value, null, r.rate, r.taxable, 0]);
          add("Credit/debit notes, registered (9B)", i.id, s * r.taxable, s * r.tax);
        } else if (large) {
          cdnur.push(["B2CL", num, gstDate(i.issue_date), t, pl, value, null, r.rate, r.taxable, 0]);
          add("Credit/debit notes, unregistered (9B)", i.id, s * r.taxable, s * r.tax);
        } else {
          // Small B2C notes are netted into the B2C small table.
          const k = `${p}|${r.rate}`;
          const e = b2cs.get(k) ?? { pos: pl, rate: r.rate, taxable: 0 };
          e.taxable = round2(e.taxable + s * r.taxable);
          b2cs.set(k, e);
          add("B2C small (7)", i.id, s * r.taxable, s * r.tax);
        }
      }
    }
    // HSN summary (Table 12), split into B2B and B2C, rate-wise.
    const tab = g ? hsn.b2b : hsn.b2c;
    for (const it of d.items.get(i.id) ?? []) {
      const rate = i.doc_kind === "bill_of_supply" ? 0 : Number(it.tax_rate);
      const code = (it.hsn_sac ?? "").replace(/\s/g, "");
      const uqc = uqcOf(it.unit, code);
      const k = `${code}|${uqc}|${rate}`;
      const amt = Number(it.amount);
      const tax = rate ? round2((amt * rate) / 100) : 0;
      const half = Math.floor((tax * 100) / 2) / 100;
      const row = tab.get(k) ?? [code, it.description.slice(0, 30), uqc, 0, 0, rate, 0, 0, 0, 0, 0];
      row[3] = round2(Number(row[3]) + s * Number(it.quantity));
      row[4] = round2(Number(row[4]) + s * (amt + tax));
      row[6] = round2(Number(row[6]) + s * amt);
      row[7] = round2(Number(row[7]) + s * (inter ? tax : 0));
      row[8] = round2(Number(row[8]) + s * (inter ? 0 : half));
      row[9] = round2(Number(row[9]) + s * (inter ? 0 : tax - half));
      tab.set(k, row);
    }
  }
  // Documents issued (Table 13), by number series.
  const docs = new Map<string, { nature: string; nums: { n: number; raw: string }[]; cancelled: number }>();
  for (const i of [...d.invoices, ...d.cancelled]) {
    if (!i.invoice_number) continue;
    const m = /^(.*?)(\d+)$/.exec(i.invoice_number);
    const series = m ? m[1] : i.invoice_number;
    const nature = i.doc_kind === "credit_note" ? "Credit Note" : i.doc_kind === "debit_note" ? "Debit Note" : "Invoices for outward supply";
    const k = `${nature}|${series}`;
    const e = docs.get(k) ?? { nature, nums: [], cancelled: 0 };
    e.nums.push({ n: m ? Number(m[2]) : 0, raw: i.invoice_number });
    if (i.status === "cancelled") e.cancelled++;
    docs.set(k, e);
  }
  const docRows: Cell[][] = [...docs.values()].map((e) => {
    const s = [...e.nums].sort((a, b) => a.n - b.n);
    return [e.nature, s[0].raw, s[s.length - 1].raw, e.nums.length, e.cancelled];
  });
  const exempRows: Cell[][] = ["Inter-State supplies to registered persons", "Intra-State supplies to registered persons", "Inter-State supplies to unregistered persons", "Intra-State supplies to unregistered persons"].map((k) => [k, exemp.get(k)?.nil ?? 0, exemp.get(k)?.exempt ?? 0, 0]);
  const hsnHead = ["HSN", "Description", "UQC", "Total Quantity", "Total Value", "Rate", "Taxable Value", "Integrated Tax Amount", "Central Tax Amount", "State/UT Tax Amount", "Cess Amount"];
  const sheets: Sheet[] = [
    { name: "b2b", head: ["GSTIN/UIN of Recipient", "Receiver Name", "Invoice Number", "Invoice date", "Invoice Value", "Place Of Supply", "Reverse Charge", "Applicable % of Tax Rate", "Invoice Type", "E-Commerce GSTIN", "Rate", "Taxable Value", "Cess Amount"], rows: b2b },
    { name: "b2cl", head: ["Invoice Number", "Invoice date", "Invoice Value", "Place Of Supply", "Applicable % of Tax Rate", "Rate", "Taxable Value", "Cess Amount", "E-Commerce GSTIN"], rows: b2cl },
    { name: "b2cs", head: ["Type", "Place Of Supply", "Applicable % of Tax Rate", "Rate", "Taxable Value", "Cess Amount", "E-Commerce GSTIN"], rows: [...b2cs.values()].filter((e) => e.taxable !== 0).map((e) => ["OE", e.pos, null, e.rate, e.taxable, 0, null]) },
    { name: "cdnr", head: ["GSTIN/UIN of Recipient", "Receiver Name", "Note Number", "Note Date", "Note Type", "Place Of Supply", "Reverse Charge", "Note Supply Type", "Note Value", "Applicable % of Tax Rate", "Rate", "Taxable Value", "Cess Amount"], rows: cdnr },
    { name: "cdnur", head: ["UR Type", "Note Number", "Note Date", "Note Type", "Place Of Supply", "Note Value", "Applicable % of Tax Rate", "Rate", "Taxable Value", "Cess Amount"], rows: cdnur },
    { name: "exemp", head: ["Description", "Nil Rated Supplies", "Exempted(other than nil rated/non GST supply)", "Non-GST Supplies"], rows: exempRows },
    { name: "hsn(b2b)", head: hsnHead, rows: [...hsn.b2b.values()] },
    { name: "hsn(b2c)", head: hsnHead, rows: [...hsn.b2c.values()] },
    { name: "docs", head: ["Nature of Document", "Sr. No. From", "Sr. No. To", "Total Number", "Cancelled"], rows: docRows },
  ];
  const order = ["B2B invoices (4)", "B2C large (5)", "B2C small (7)", "Credit/debit notes, registered (9B)", "Credit/debit notes, unregistered (9B)", "Nil rated / exempt (8)"];
  return { sheets, summary: order.map((sec) => ({ section: sec, count: sum.get(sec)?.count.size ?? 0, taxable: sum.get(sec)?.taxable ?? 0, tax: sum.get(sec)?.tax ?? 0 })) };
}

// Units on the GST portal's UQC list.
const UQC: Record<string, string> = {
  nos: "NOS", no: "NOS", pcs: "PCS", pc: "PCS", piece: "PCS", set: "SET", sets: "SET", pair: "PRS", pairs: "PRS", box: "BOX", kg: "KGS", kgs: "KGS",
  gm: "GMS", g: "GMS", gms: "GMS", ltr: "LTR", l: "LTR", litre: "LTR", mtr: "MTR", m: "MTR", meter: "MTR", "sq.ft": "SQF", sqft: "SQF", rft: "OTH",
  hour: "OTH", day: "OTH", month: "OTH", year: "OTH", job: "OTH", ton: "TON", dozen: "DOZ", doz: "DOZ", bag: "BAG", roll: "ROL", unit: "UNT", units: "UNT",
};
function uqcOf(unit: string | null, hsn: string) {
  // Services (SAC codes start with 99) take NA.
  if (hsn.startsWith("99")) return "NA";
  return UQC[(unit ?? "").trim().toLowerCase()] ?? (unit ? "OTH" : "NOS");
}

// ---------------------------------------------------------------- Tally
const x = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const amt = (n: number) => round2(n).toFixed(2);
const tdate = (iso: string) => iso.replace(/-/g, "");
const envelope = (report: string, body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE>\n<HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>\n<BODY><IMPORTDATA>\n<REQUESTDESC><REPORTNAME>${report}</REPORTNAME></REQUESTDESC>\n<REQUESTDATA>\n${body}</REQUESTDATA>\n</IMPORTDATA></BODY>\n</ENVELOPE>\n`;

type Entry = { ledger: string; amount: number; party?: boolean; bill?: { name: string; type: string } };
// Tally signs: debits are negative with ISDEEMEDPOSITIVE Yes; credits positive.
function voucher(type: string, date: string, number: string, party: string | null, narration: string, entries: Entry[]) {
  const lines = entries
    .filter((e) => round2(e.amount) !== 0)
    .map((e) => {
      const debit = e.amount < 0;
      const bill = e.bill ? `<BILLALLOCATIONS.LIST><NAME>${x(e.bill.name)}</NAME><BILLTYPE>${e.bill.type}</BILLTYPE><AMOUNT>${amt(e.amount)}</AMOUNT></BILLALLOCATIONS.LIST>` : "";
      return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${x(e.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${debit ? "Yes" : "No"}</ISDEEMEDPOSITIVE>${e.party ? "<ISPARTYLEDGER>Yes</ISPARTYLEDGER>" : ""}<AMOUNT>${amt(e.amount)}</AMOUNT>${bill}</ALLLEDGERENTRIES.LIST>`;
    })
    .join("\n");
  return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${type}" ACTION="Create" OBJVIEW="Accounting Voucher View">\n<DATE>${tdate(date)}</DATE><VOUCHERTYPENAME>${type}</VOUCHERTYPENAME><VOUCHERNUMBER>${x(number)}</VOUCHERNUMBER>${party ? `<PARTYLEDGERNAME>${x(party)}</PARTYLEDGERNAME>` : ""}<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW><NARRATION>${x(narration)}</NARRATION>\n${lines}\n</VOUCHER></TALLYMESSAGE>\n`;
}

export function tallyFiles(d: Data, L: Ledgers) {
  const party = (id: string) => (d.clients.get(id)?.company_name || "Customer").trim();
  const bankOf = (m: PaymentMode) => (m === "cash" ? L.cash : L.bank);
  const v: string[] = [];
  for (const i of d.invoices) {
    const total = Number(i.total);
    const ro = Number(i.round_off_amount);
    const cg = Number(i.cgst_total), sg = Number(i.sgst_total), ig = Number(i.igst_total);
    // Sales ledger takes whatever balances the voucher (covers old after-GST discounts).
    const sales = round2(total - cg - sg - ig - ro);
    const p = party(i.client_id);
    const num = i.invoice_number ?? i.id.slice(0, 8);
    const orig = i.original_invoice_id ? d.originals.get(i.original_invoice_id) : undefined;
    if (i.doc_kind === "credit_note") {
      v.push(voucher("Credit Note", i.issue_date, num, p, `${i.note_reason ?? "Credit note"}${orig?.invoice_number ? ` against ${orig.invoice_number}` : ""}`, [
        { ledger: p, amount: total, party: true, bill: orig?.invoice_number ? { name: orig.invoice_number, type: "Agst Ref" } : undefined },
        { ledger: L.sales, amount: -sales }, { ledger: L.cgst, amount: -cg }, { ledger: L.sgst, amount: -sg }, { ledger: L.igst, amount: -ig }, { ledger: L.round, amount: -ro },
      ]));
    } else {
      v.push(voucher(i.doc_kind === "debit_note" ? "Debit Note" : "Sales", i.issue_date, num, p, `${KIND[i.doc_kind] ?? "Invoice"} ${num}`, [
        { ledger: p, amount: -total, party: true, bill: { name: num, type: "New Ref" } },
        { ledger: L.sales, amount: sales }, { ledger: L.cgst, amount: cg }, { ledger: L.sgst, amount: sg }, { ledger: L.igst, amount: ig }, { ledger: L.round, amount: ro },
      ]));
    }
  }
  let n = 0;
  for (const r of d.receipts) {
    const p = party(r.client_id);
    const num = r.number ?? `R-${++n}`;
    if (r.kind === "refund")
      v.push(voucher("Payment", r.date, num, p, `Refund${r.ref ? ` ${r.ref}` : ""}`, [{ ledger: p, amount: -r.amount, party: true, bill: { name: num, type: "On Account" } }, { ledger: bankOf(r.method), amount: r.amount }]));
    else
      v.push(voucher("Receipt", r.date, num, p, `${MODE_LABEL[r.method] ?? r.method}${r.ref ? ` ${r.ref}` : ""}`, [{ ledger: bankOf(r.method), amount: -r.amount }, { ledger: p, amount: r.amount, party: true, bill: { name: num, type: "On Account" } }]));
  }
  n = 0;
  for (const e of d.expenses) {
    const gst = Number(e.tax_amount);
    v.push(voucher("Payment", e.expense_date, e.reference_no || `EXP-${++n}`, null, [e.vendor, e.description].filter(Boolean).join(" · ") || e.category, [
      { ledger: e.category, amount: -round2(Number(e.amount) - gst) }, { ledger: L.inputGst, amount: -gst }, { ledger: bankOf(e.method), amount: Number(e.amount) },
    ]));
  }
  // Masters: customers, expense heads and the ledgers named above.
  const ledger = (name: string, parent: string, extra = "") =>
    `<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${x(name)}" ACTION="Create"><NAME.LIST><NAME>${x(name)}</NAME></NAME.LIST><PARENT>${x(parent)}</PARENT>${extra}</LEDGER></TALLYMESSAGE>\n`;
  const used = new Set([...d.invoices.map((i) => i.client_id), ...d.receipts.map((r) => r.client_id)]);
  const masters: string[] = [];
  const seen = new Set<string>();
  for (const id of used) {
    const c = d.clients.get(id);
    const name = party(id);
    if (seen.has(name)) continue;
    seen.add(name);
    const g = (c?.gstin ?? "").toUpperCase();
    const gst = validGstin(g) ? `<GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE><PARTYGSTIN>${g}</PARTYGSTIN><LEDSTATENAME>${x(d.states.find((s) => s.code === g.slice(0, 2))?.name ?? "")}</LEDSTATENAME>` : "<GSTREGISTRATIONTYPE>Unregistered/Consumer</GSTREGISTRATIONTYPE>";
    masters.push(ledger(name, L.debtors, `<ISBILLWISEON>Yes</ISBILLWISEON>${gst}`));
  }
  for (const cat of new Set(d.expenses.map((e) => e.category))) if (!seen.has(cat)) (seen.add(cat), masters.push(ledger(cat, L.expenses)));
  const fixed: [string, string][] = [[L.sales, "Sales Accounts"], [L.cgst, "Duties & Taxes"], [L.sgst, "Duties & Taxes"], [L.igst, "Duties & Taxes"], [L.inputGst, "Duties & Taxes"], [L.round, "Indirect Expenses"], [L.bank, "Bank Accounts"]];
  for (const [name, parent] of fixed) if (!seen.has(name)) (seen.add(name), masters.push(ledger(name, parent)));
  return { masters: envelope("All Masters", masters.join("")), vouchers: envelope("Vouchers", v.join("")), count: v.length };
}
