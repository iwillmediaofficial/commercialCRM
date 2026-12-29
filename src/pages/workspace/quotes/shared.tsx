import type { ReactNode } from "react";
import type { Tables } from "../../../lib/supabase";
import type { Json } from "../../../lib/database.types";
import { date, inr } from "../../../lib/format";
import { StoredImage } from "../../../components/Files";
import { Badge } from "../../../components/ui";
import type { Branch } from "../../../lib/branches";
import { stateName, type GstState } from "../../../lib/gst";
import { amountInWords, type Client, type Settings } from "../invoices/shared";
import { SectionsView, readSections } from "./proposal";

// ---------------------------------------------------------------------------
// Types, labels and the totals rules (the database uses the same rules).
// ---------------------------------------------------------------------------
export type Quote = Tables<"quotes">;
export type QuoteItem = Tables<"quote_items">;
export type QuoteLead = { id: string; name: string; company: string | null; phone: string | null; email: string | null; converted_client_id: string | null };
export type Charge = { label: string; amount: number; tax_rate: number };

export const QUOTE_STATUS: [string, string, string][] = [
  ["draft", "Draft", "bg-slate-100 text-slate-700"],
  ["sent", "Sent", "bg-sky-100 text-sky-800"],
  ["accepted", "Accepted", "bg-green-100 text-green-800"],
  ["declined", "Declined", "bg-red-100 text-red-700"],
  ["expired", "Expired", "bg-amber-100 text-amber-800"],
];
export const QUOTE_STATUS_LABEL = Object.fromEntries(QUOTE_STATUS.map(([k, l]) => [k, l])) as Record<string, string>;

export function QuoteStatusBadge({ status }: { status: string }) {
  const tone = QUOTE_STATUS.find(([k]) => k === status)?.[2];
  return <Badge tone={tone}>{QUOTE_STATUS_LABEL[status] ?? status}</Badge>;
}

export const DOC_LABEL: Record<string, string> = { estimate: "Estimate", proforma: "Pro forma", proposal: "Proposal" };
export const DOC_TITLE: Record<string, string> = { estimate: "ESTIMATE", proforma: "PRO FORMA INVOICE", proposal: "PROPOSAL" };
export const quoteNo = (q: { number?: string | null }) => q.number || "Draft";

export const round2 = (n: number) => Math.round(n * 100) / 100;

export function charges(json: Json | null | undefined): Charge[] {
  if (!Array.isArray(json)) return [];
  return json
    .filter((c): c is Record<string, Json> => !!c && typeof c === "object" && !Array.isArray(c))
    .map((c) => ({ label: String(c.label ?? ""), amount: Number(c.amount) || 0, tax_rate: Number(c.tax_rate) || 0 }));
}

export type TotalsInput = {
  lines: { quantity: number; rate: number; discount_percent: number; tax_rate: number }[];
  discount_type: string;
  discount_value: number;
  charges: Charge[];
  round_off: boolean;
};

// Same order as private.quote_totals: line discounts, overall discount shared by value, GST, charges, round off.
export function quoteTotals(t: TotalsInput) {
  const amounts = t.lines.map((l) => round2(l.quantity * l.rate * (1 - l.discount_percent / 100)));
  const subtotal = round2(amounts.reduce((s, a) => s + a, 0));
  const discount =
    t.discount_type === "percent" ? round2((subtotal * Math.min(t.discount_value, 100)) / 100) : Math.min(t.discount_value, subtotal);
  const lineTax = t.lines.reduce((s, l, i) => {
    const a = amounts[i];
    const share = subtotal > 0 ? (a * discount) / subtotal : 0;
    return s + round2(((a - share) * l.tax_rate) / 100);
  }, 0);
  const chargesTotal = round2(t.charges.reduce((s, c) => s + round2(c.amount), 0));
  const chargesTax = t.charges.reduce((s, c) => s + round2((c.amount * c.tax_rate) / 100), 0);
  const before = round2(subtotal - discount + chargesTotal + lineTax + chargesTax);
  const roundOff = t.round_off ? round2(Math.round(before) - before) : 0;
  return {
    amounts,
    subtotal,
    discount: round2(discount),
    chargesTotal,
    taxable: round2(subtotal - discount + chargesTotal),
    tax: round2(lineTax + chargesTax),
    roundOff,
    total: round2(before + roundOff),
  };
}

// Who the document is for: the client, else the lead.
export function partyOf(q: Pick<Quote, "client_id" | "lead_id">, clients: Client[], leads: QuoteLead[]) {
  const c = q.client_id ? clients.find((x) => x.id === q.client_id) : undefined;
  if (c) return { name: c.company_name, nameMl: c.name_ml, person: c.contact_person, address: c.address, phone: c.phone, email: c.email, gstin: c.gstin };
  const l = q.lead_id ? leads.find((x) => x.id === q.lead_id) : undefined;
  if (l) return { name: l.company || l.name, nameMl: null as string | null, person: l.company ? l.name : null, address: null, phone: l.phone, email: l.email, gstin: null };
  return null;
}

// Short message for WhatsApp, with the customer link when there is one.
export function shareText(q: Quote, companyName: string, link?: string | null) {
  const label = DOC_LABEL[q.doc_type] ?? "Estimate";
  return [
    `${label} ${quoteNo(q)} from ${companyName}`,
    q.title ? q.title : null,
    `Total: ${inr(q.total)}`,
    q.valid_until ? `Valid until ${date(q.valid_until)}` : null,
    link ? `View and accept here: ${link}` : "Please let us know if you would like to go ahead.",
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------------------
// The printed document: Standard, or With pictures (one photo per line).
// ---------------------------------------------------------------------------
function Line({ label, value, strong }: { label: string; value: ReactNode; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? "font-semibold" : ""}`}>
      <span className={strong ? "" : "text-slate-500"}>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

export function QuoteDocument({
  quote,
  items,
  party,
  settings,
  branch,
  states,
  preparedBy,
  logoUrl,
  imageUrls,
}: {
  quote: Quote;
  items: QuoteItem[];
  party: ReturnType<typeof partyOf>;
  settings: Settings | null;
  branch?: Branch | null;
  states: GstState[];
  preparedBy?: string;
  logoUrl?: string | null;
  // On the customer's page: signed links by image path, instead of signed-in loading.
  imageUrls?: Record<string, string>;
}) {
  const pictures = quote.template === "pictures";
  const company = settings?.legal_name || settings?.company_name || "";
  const homeState = branch?.state_code || settings?.state_code || null;
  const intra = !quote.place_of_supply || !homeState || quote.place_of_supply === homeState;
  const tax = Number(quote.tax_total) || 0;
  const half = Math.floor((tax * 100) / 2) / 100;
  const addr = branch?.address
    ? [branch.address, [branch.city, stateName(states, branch.state_code), branch.postal_code].filter(Boolean).join(", ")]
    : [settings?.address, [settings?.city, settings?.state, settings?.postal_code].filter(Boolean).join(", ")];
  const gstin = branch?.gstin || settings?.gstin;
  const phone = branch?.phone || settings?.phone;
  const ch = charges(quote.charges);
  const hasLineDisc = items.some((i) => Number(i.discount_percent) > 0);
  const label = DOC_LABEL[quote.doc_type] ?? "Estimate";
  const sections = quote.doc_type === "proposal" ? readSections(quote.sections) : [];
  const values = { client: party?.name, contact: party?.person, company, salesperson: preparedBy, date: quote.issue_date, valid_until: quote.valid_until, total: quote.total, number: quote.number };

  return (
    <div className="quote-doc bg-white text-sm text-slate-800">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          {logoUrl && <img src={logoUrl} alt="" className="max-h-16 max-w-[160px] object-contain" />}
          <div>
            <div className="text-lg font-bold">{company}</div>
            {addr.filter(Boolean).map((a, i) => (
              <div key={i} className="whitespace-pre-line text-slate-600">{a}</div>
            ))}
            <div className="text-slate-600">{[phone, settings?.email, settings?.website].filter(Boolean).join(" · ")}</div>
            {gstin && <div>GSTIN: <span className="font-medium">{gstin}</span></div>}
          </div>
        </div>
        <div className="text-right">
          <div className="text-2xl font-bold tracking-wide text-brand-700">{DOC_TITLE[quote.doc_type] ?? "ESTIMATE"}</div>
          {quote.title && <div className="mt-1 max-w-xs font-medium">{quote.title}</div>}
        </div>
      </div>

      <div className="mt-4 grid gap-4 rounded-md bg-slate-50 p-3 ring-1 ring-slate-200 sm:grid-cols-2">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Prepared for</div>
          <div className="font-semibold">{party?.name}</div>
          {party?.nameMl && <div lang="ml">{party.nameMl}</div>}
          {party?.person && <div>{party.person}</div>}
          {party?.address && <div className="whitespace-pre-line text-slate-600">{party.address}</div>}
          {(party?.phone || party?.email) && <div className="text-slate-600">{[party?.phone, party?.email].filter(Boolean).join(" · ")}</div>}
          {party?.gstin && <div>GSTIN: {party.gstin}</div>}
        </div>
        <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 sm:justify-self-end">
          <span className="text-slate-500">{label} no</span>
          <span className="font-semibold">{quoteNo(quote)}</span>
          <span className="text-slate-500">Date</span>
          <span>{date(quote.issue_date)}</span>
          {quote.valid_until && (
            <>
              <span className="text-slate-500">Valid until</span>
              <span>{date(quote.valid_until)}</span>
            </>
          )}
          {quote.reference && (
            <>
              <span className="text-slate-500">Reference</span>
              <span>{quote.reference}</span>
            </>
          )}
          {quote.place_of_supply && (
            <>
              <span className="text-slate-500">Place of supply</span>
              <span>{stateName(states, quote.place_of_supply) || quote.place_of_supply} ({quote.place_of_supply})</span>
            </>
          )}
        </div>
      </div>

      <SectionsView sections={sections} values={values} />
      {sections.length > 0 && <h3 className="mt-6 border-b border-slate-200 pb-1 text-base font-semibold text-brand-700">Pricing</h3>}

      <table className="mt-4 w-full border-collapse text-left">
        <thead>
          <tr className="bg-brand-700 text-xs uppercase text-white">
            <th className="px-2 py-2">#</th>
            {pictures && <th className="px-2 py-2">Picture</th>}
            <th className="px-2 py-2">Item</th>
            <th className="px-2 py-2 text-right">Qty</th>
            <th className="px-2 py-2 text-right">Rate</th>
            {hasLineDisc && <th className="px-2 py-2 text-right">Disc</th>}
            <th className="px-2 py-2 text-right">GST</th>
            <th className="px-2 py-2 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i, n) => (
            <tr key={i.id} className="border-b border-slate-200 align-top" style={{ breakInside: "avoid" }}>
              <td className="px-2 py-2">{n + 1}</td>
              {pictures && (
                <td className="px-2 py-2">
                  <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded bg-slate-50 ring-1 ring-slate-200">
                    {i.image_path && i.show_image && imageUrls ? (
                      imageUrls[i.image_path] ? <img src={imageUrls[i.image_path]} alt="" className="h-full w-full object-contain" /> : <span className="text-[10px] text-slate-400">No picture</span>
                    ) : i.image_path && i.show_image ? (
                      <StoredImage storageKey={i.image_path} className="h-full w-full object-contain" />
                    ) : (
                      <span className="text-[10px] text-slate-400">No picture</span>
                    )}
                  </div>
                </td>
              )}
              <td className="px-2 py-2">
                <div className="font-medium">{i.name}</div>
                {i.details && <div className="whitespace-pre-line text-xs text-slate-600">{i.details}</div>}
                {i.hsn_sac && <div className="text-xs text-slate-500">HSN/SAC {i.hsn_sac}</div>}
              </td>
              <td className="px-2 py-2 text-right">
                {Number(i.quantity)}
                {i.unit ? ` ${i.unit}` : ""}
              </td>
              <td className="px-2 py-2 text-right tabular-nums">{inr(i.rate)}</td>
              {hasLineDisc && <td className="px-2 py-2 text-right">{Number(i.discount_percent) ? `${Number(i.discount_percent)}%` : ""}</td>}
              <td className="px-2 py-2 text-right">{Number(i.tax_rate)}%</td>
              <td className="px-2 py-2 text-right tabular-nums">{inr(i.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-4 flex flex-wrap justify-between gap-6" style={{ breakInside: "avoid" }}>
        <div className="min-w-[220px] max-w-sm flex-1 space-y-3">
          {quote.terms && (
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Terms & conditions</div>
              <div className="whitespace-pre-line">{quote.terms}</div>
            </div>
          )}
          {quote.notes && (
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Notes</div>
              <div className="whitespace-pre-line">{quote.notes}</div>
            </div>
          )}
          {quote.doc_type === "proforma" && settings?.bank_details && (
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Bank details</div>
              <div className="whitespace-pre-line">{settings.bank_details}</div>
            </div>
          )}
        </div>
        <div className="w-full max-w-xs space-y-1">
          <Line label="Subtotal" value={inr(quote.subtotal)} />
          {Number(quote.discount_amount) > 0 && (
            <Line
              label={quote.discount_type === "percent" ? `Discount (${Number(quote.discount_value)}%)` : "Discount"}
              value={`− ${inr(quote.discount_amount)}`}
            />
          )}
          {ch.map((c, i) => (
            <Line key={i} label={c.label} value={inr(c.amount)} />
          ))}
          {tax > 0 &&
            (intra ? (
              <>
                <Line label="CGST" value={inr(half)} />
                <Line label="SGST" value={inr(round2(tax - half))} />
              </>
            ) : (
              <Line label="IGST" value={inr(tax)} />
            ))}
          {Number(quote.round_off_amount) !== 0 && <Line label="Round off" value={inr(quote.round_off_amount)} />}
          <div className="mt-2 flex justify-between rounded bg-brand-700 px-3 py-2 text-base font-bold text-white">
            <span>{quote.doc_type === "estimate" ? "ESTIMATED TOTAL" : "TOTAL"}</span>
            <span className="tabular-nums">{inr(quote.total)}</span>
          </div>
          <div className="pt-1 text-right text-xs italic text-slate-500">{amountInWords(Number(quote.total) || 0)}</div>
        </div>
      </div>

      <div className="mt-10 grid grid-cols-2 gap-8" style={{ breakInside: "avoid" }}>
        <div>
          <div className="h-12" />
          <div className="border-t border-slate-400 pt-1 text-xs">
            Prepared by{preparedBy ? `: ${preparedBy}` : ""}
            <br />
            For {company}
          </div>
        </div>
        <div>
          {quote.status === "accepted" && quote.decided_by_customer ? (
            <div className="flex h-12 items-end">
              {quote.accepted_signature ? <img src={quote.accepted_signature} alt="Signature" className="max-h-12 max-w-[200px]" /> : <span className="text-xs italic text-green-700">Accepted online</span>}
            </div>
          ) : (
            <div className="h-12" />
          )}
          <div className="border-t border-slate-400 pt-1 text-xs">
            Client acceptance
            <br />
            {quote.status === "accepted" && quote.decided_by_customer
              ? `Accepted online by ${quote.accepted_name ?? "the customer"}${quote.decided_at ? ` on ${date(quote.decided_at)}` : ""}`
              : "Name, signature and date"}
          </div>
        </div>
      </div>
    </div>
  );
}

export const customerLink = (token: string | null | undefined) => (token ? `${window.location.origin}/q/${token}` : null);
