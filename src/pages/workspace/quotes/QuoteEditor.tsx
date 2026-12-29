import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { useWorkspace } from "../../../lib/workspace";
import { useAuth } from "../../../lib/auth";
import { inr } from "../../../lib/format";
import { useBranches } from "../../../lib/branches";
import { useGstStates } from "../../../lib/gst";
import { rateBeforeTax, type CatalogItem } from "../../../lib/catalog";
import type { Person } from "../../../lib/members";
import { ProductPicker } from "../../../components/ProductPicker";
import { StoredImage } from "../../../components/Files";
import { Alert, Button, Drawer, Field, Input, Select, Spinner, Textarea } from "../../../components/ui";
import { addDays, friendlyError, todayIso, type Client, type Settings } from "../invoices/shared";
import { charges as readCharges, quoteTotals, DOC_LABEL, type QuoteLead } from "./shared";
import { SectionsEditor, readSections, type Section } from "./proposal";
import type { Json } from "../../../lib/database.types";

type LineDraft = {
  id?: string;
  catalog_item_id?: string | null;
  name: string;
  details: string;
  image_path: string | null;
  show_image: boolean;
  hsn_sac: string;
  unit: string;
  quantity: string;
  rate: string;
  discount_percent: string;
  tax_rate: string;
};
type ChargeDraft = { label: string; amount: string; tax_rate: string };

export type DocType = "estimate" | "proforma" | "proposal";
export type EditorStart = { docType?: DocType; clientId?: string; leadId?: string };

export function QuoteEditor({
  quoteId,
  start,
  settings,
  clients,
  leads,
  people,
  onClose,
  onSaved,
}: {
  quoteId: string | null;
  start?: EditorStart;
  settings: Settings | null;
  clients: Client[];
  leads: QuoteLead[];
  people: Person[];
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const { workspace, isAdmin, hasModule } = useWorkspace();
  const { session } = useAuth();
  const user = session?.user;
  const states = useGstStates();
  const { branches } = useBranches(workspace.id);
  const gstOn = (settings?.gst_status ?? "regular") === "regular";
  const taxDefault = gstOn ? String(settings?.default_tax_rate ?? 18) : "0";
  const validDays = settings?.quote_valid_days ?? 15;
  const blankLine = (): LineDraft => ({ name: "", details: "", image_path: null, show_image: true, hsn_sac: "", unit: "", quantity: "1", rate: "", discount_percent: "", tax_rate: taxDefault });

  const [loading, setLoading] = useState(!!quoteId);
  const [status, setStatus] = useState("draft");
  const [number, setNumber] = useState<string | null>(null);
  const [form, setForm] = useState({
    doc_type: (start?.docType ?? "estimate") as DocType,
    party: start?.leadId && !start?.clientId ? "lead" : "client",
    client_id: start?.clientId ?? "",
    lead_id: start?.leadId ?? "",
    branch_id: "",
    title: "",
    reference: "",
    issue_date: todayIso(),
    valid_until: validDays ? addDays(todayIso(), validDays) : "",
    assigned_to: user?.id ?? "",
    place_of_supply: settings?.state_code ?? "",
    template: settings?.quote_template ?? "standard",
    discount_type: "amount",
    discount_value: "",
    round_off: true,
    notes: "",
    terms: settings?.quote_terms ?? "",
    internal_note: "",
  });
  const [lines, setLines] = useState<LineDraft[]>([blankLine()]);
  const [sections, setSections] = useState<Section[]>([]);
  const [extra, setExtra] = useState<ChargeDraft[]>([]);
  const [leadSearch, setLeadSearch] = useState("");
  const [picking, setPicking] = useState(false);
  const [nextNumber, setNextNumber] = useState("");
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => {
    if (!quoteId) return;
    (async () => {
      const [{ data: q, error: e1 }, { data: its }] = await Promise.all([
        supabase.from("quotes").select("*").eq("id", quoteId).single(),
        supabase.from("quote_items").select("*").eq("quote_id", quoteId).order("position"),
      ]);
      if (e1 || !q) {
        setError(e1?.message ?? "Not found.");
        setLoading(false);
        return;
      }
      setStatus(q.status);
      setNumber(q.number);
      setForm({
        doc_type: q.doc_type as DocType,
        party: q.client_id ? "client" : "lead",
        client_id: q.client_id ?? "",
        lead_id: q.lead_id ?? "",
        branch_id: q.branch_id ?? "",
        title: q.title ?? "",
        reference: q.reference ?? "",
        issue_date: q.issue_date,
        valid_until: q.valid_until ?? "",
        assigned_to: q.assigned_to ?? "",
        place_of_supply: q.place_of_supply ?? "",
        template: q.template,
        discount_type: q.discount_type,
        discount_value: Number(q.discount_value) ? String(q.discount_value) : "",
        round_off: q.round_off,
        notes: q.notes ?? "",
        terms: q.terms ?? "",
        internal_note: q.internal_note ?? "",
      });
      setSections(readSections(q.sections));
      setExtra(readCharges(q.charges).map((c) => ({ label: c.label, amount: String(c.amount), tax_rate: String(c.tax_rate) })));
      const rows = (its ?? []).map((i) => ({
        id: i.id,
        catalog_item_id: i.catalog_item_id,
        name: i.name,
        details: i.details ?? "",
        image_path: i.image_path,
        show_image: i.show_image,
        hsn_sac: i.hsn_sac ?? "",
        unit: i.unit ?? "",
        quantity: String(i.quantity),
        rate: String(i.rate),
        discount_percent: Number(i.discount_percent) ? String(i.discount_percent) : "",
        tax_rate: String(i.tax_rate),
      }));
      setLines(rows.length ? rows : [blankLine()]);
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteId]);

  // The number it will get when sent (for the hint).
  useEffect(() => {
    if (number) return;
    let live = true;
    supabase
      .rpc("preview_document_number", { p_ws: workspace.id, p_type: form.doc_type, p_branch: form.branch_id || null, p_date: form.issue_date || null })
      .then(({ data }) => live && setNextNumber(data ?? ""));
    return () => {
      live = false;
    };
  }, [workspace.id, form.doc_type, form.branch_id, form.issue_date, number]);

  const charges = extra
    .filter((c) => c.label.trim() && Number(c.amount) > 0)
    .map((c) => ({ label: c.label.trim(), amount: Number(c.amount) || 0, tax_rate: Number(c.tax_rate) || 0 }));
  const totals = quoteTotals({
    lines: lines.map((l) => ({
      quantity: Number(l.quantity) || 0,
      rate: Number(l.rate) || 0,
      discount_percent: Math.min(Number(l.discount_percent) || 0, 100),
      tax_rate: Number(l.tax_rate) || 0,
    })),
    discount_type: form.discount_type,
    discount_value: Number(form.discount_value) || 0,
    charges,
    round_off: form.round_off,
  });

  const shownLeads = useMemo(() => {
    const s = leadSearch.trim().toLowerCase();
    const list = s ? leads.filter((l) => [l.name, l.company, l.phone].some((v) => v?.toLowerCase().includes(s))) : leads;
    const chosen = leads.find((l) => l.id === form.lead_id);
    const top = list.slice(0, 200);
    return chosen && !top.includes(chosen) ? [chosen, ...top] : top;
  }, [leads, leadSearch, form.lead_id]);
  const openBranches = branches.filter((b) => b.is_active || b.id === form.branch_id);
  const activePeople = people.filter((p) => p.is_active || p.user_id === form.assigned_to);

  function setLine(idx: number, patch: Partial<LineDraft>) {
    setLines((ls) => ls.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }
  function move(idx: number, by: number) {
    const to = idx + by;
    if (to < 0 || to >= lines.length) return;
    const copy = [...lines];
    [copy[idx], copy[to]] = [copy[to], copy[idx]];
    setLines(copy);
  }
  function addProducts(picked: CatalogItem[]) {
    const added = picked.map((p) => ({
      catalog_item_id: p.id,
      name: p.name,
      details: p.description ?? "",
      image_path: p.image_path,
      show_image: true,
      hsn_sac: p.hsn_sac ?? "",
      unit: p.unit ?? "",
      quantity: "1",
      rate: String(rateBeforeTax(p)),
      discount_percent: "",
      tax_rate: gstOn ? String(p.tax_rate) : "0",
    }));
    const keep = lines.filter((l) => l.id || l.name.trim() || l.rate);
    setLines([...keep, ...added]);
    if (added.some((a) => a.image_path) && !quoteId && form.template === "standard" && !lines.some((l) => l.name.trim())) set({ template: "pictures" });
    setPicking(false);
  }

  async function save(markSent: boolean) {
    setError("");
    const filled = lines.filter((l) => l.name.trim());
    if (form.party === "client" && !form.client_id) return setError("Choose a client.");
    if (form.party === "lead" && !form.lead_id) return setError("Choose a lead.");
    if (!filled.length) return setError("Add at least one line with a name.");
    if (filled.some((l) => !(Number(l.quantity) > 0))) return setError("Quantity must be more than 0 on every line.");
    if (filled.some((l) => Number(l.discount_percent) > 100)) return setError("A line discount can't be more than 100%.");
    if (form.valid_until && form.valid_until < form.issue_date) return setError("Valid until can't be before the date.");
    if (markSent && !(totals.total > 0)) return setError("Add at least one line with a rate above ₹0 first.");
    setBusy(true);
    const { data, error } = await supabase.rpc("save_quote", {
      p_workspace_id: workspace.id,
      p_quote_id: quoteId ?? createdId ?? null,
      p_header: {
        doc_type: form.doc_type,
        client_id: form.party === "client" ? form.client_id : "",
        lead_id: form.party === "lead" ? form.lead_id : form.lead_id && form.client_id ? form.lead_id : "",
        ...(status === "draft" ? { branch_id: form.branch_id } : {}),
        title: form.title,
        reference: form.reference,
        issue_date: form.issue_date,
        valid_until: form.valid_until,
        assigned_to: form.assigned_to,
        place_of_supply: form.place_of_supply,
        template: form.template,
        discount_type: form.discount_type,
        discount_value: Number(form.discount_value) || 0,
        charges,
        round_off: form.round_off,
        notes: form.notes,
        terms: form.terms,
        internal_note: form.internal_note,
      },
      p_items: filled.map((l) => ({
        id: l.id ?? null,
        catalog_item_id: l.catalog_item_id ?? null,
        name: l.name.trim(),
        details: l.details,
        image_path: l.image_path,
        show_image: l.show_image,
        hsn_sac: l.hsn_sac.trim(),
        unit: l.unit.trim(),
        quantity: Number(l.quantity) || 1,
        rate: Number(l.rate) || 0,
        discount_percent: Number(l.discount_percent) || 0,
        tax_rate: Number(l.tax_rate) || 0,
      })),
      p_mark_sent: markSent,
    });
    setBusy(false);
    if (error || !data) return setError(friendlyError(error?.message ?? "Could not save."));
    setCreatedId(data);
    if (form.doc_type === "proposal" || sections.length) {
      const clean = form.doc_type === "proposal" ? sections.filter((x) => x.title.trim() || x.body.trim()) : [];
      const { error: e2 } = await supabase.from("quotes").update({ sections: clean as unknown as Json }).eq("id", data);
      if (e2) return setError(`Saved, but the sections could not be saved: ${e2.message}`);
    }
    onSaved(data);
  }

  const label = DOC_LABEL[form.doc_type];
  const title = quoteId ? `Edit ${label.toLowerCase()} ${number ?? "(draft)"}` : `New ${label.toLowerCase()}`;
  if (loading)
    return (
      <Drawer title={title} onClose={onClose}>
        <Spinner />
      </Drawer>
    );

  return (
    <Drawer title={title} onClose={onClose}>
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          save(false);
        }}
      >
        {error && <Alert>{error}</Alert>}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Type">
            <Select value={form.doc_type} disabled={status !== "draft"} onChange={(e) => set({ doc_type: e.target.value as DocType })}>
              <option value="estimate">Estimate / quotation</option>
              {(hasModule("sales_pro") || form.doc_type === "proposal") && <option value="proposal">Proposal (sections + prices)</option>}
              <option value="proforma">Pro forma invoice</option>
            </Select>
          </Field>
          <Field label="Layout" hint="With pictures prints the product photo on each line.">
            <div className="flex gap-2 pt-1">
              {[
                ["standard", "Standard"],
                ["pictures", "With pictures"],
              ].map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => set({ template: k })}
                  className={`rounded-full px-3 py-1 text-sm font-medium ring-1 ${form.template === k ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50"}`}
                >
                  {l}
                </button>
              ))}
            </div>
          </Field>

          <div className="sm:col-span-2">
            <div className="mb-1 flex items-center gap-4 text-sm font-medium text-slate-700">
              For
              {[
                ["client", "A client"],
                ["lead", "A lead"],
              ].map(([k, l]) => (
                <label key={k} className="flex items-center gap-1 font-normal">
                  <input type="radio" name="party" checked={form.party === k} onChange={() => set({ party: k })} /> {l}
                </label>
              ))}
            </div>
            {form.party === "client" ? (
              <Select aria-label="Client" value={form.client_id} onChange={(e) => set({ client_id: e.target.value })}>
                <option value="">Choose a client…</option>
                {clients
                  .filter((c) => c.status === "active" || c.id === form.client_id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>{c.company_name}</option>
                  ))}
              </Select>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                <Input placeholder="Search leads by name, company or phone" value={leadSearch} onChange={(e) => setLeadSearch(e.target.value)} />
                <Select aria-label="Lead" value={form.lead_id} onChange={(e) => set({ lead_id: e.target.value })}>
                  <option value="">Choose a lead…</option>
                  {shownLeads.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                      {l.company ? ` (${l.company})` : ""}
                      {l.phone ? ` · ${l.phone}` : ""}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>

          <Field label="Title" hint="Optional, e.g. Office furniture for 2nd floor">
            <Input value={form.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
          </Field>
          <Field label="Number" hint={number ? undefined : nextNumber ? `Given when it is sent: ${nextNumber}` : "Given when it is sent."}>
            <Input value={number ?? ""} disabled placeholder="Automatic" />
          </Field>
          <Field label="Date">
            <Input
              type="date"
              required
              value={form.issue_date}
              onChange={(e) => set({ issue_date: e.target.value, valid_until: validDays && e.target.value && !quoteId ? addDays(e.target.value, validDays) : form.valid_until })}
            />
          </Field>
          <Field label="Valid until">
            <Input type="date" value={form.valid_until} onChange={(e) => set({ valid_until: e.target.value })} />
          </Field>
          <Field label="Salesperson">
            <Select value={form.assigned_to} disabled={!isAdmin} onChange={(e) => set({ assigned_to: e.target.value })}>
              {!form.assigned_to && <option value="">Choose…</option>}
              {activePeople.map((p) => (
                <option key={p.user_id} value={p.user_id}>{p.full_name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Place of supply" hint="Customer's state. Another state means IGST.">
            <Select value={form.place_of_supply} onChange={(e) => set({ place_of_supply: e.target.value })}>
              <option value="">Not set</option>
              {states.map((s) => (
                <option key={s.code} value={s.code}>{s.name} ({s.code})</option>
              ))}
            </Select>
          </Field>
          {openBranches.length > 0 && (
            <Field label="Branch" hint={status === "draft" ? "Sets the address, GSTIN and number series." : "Can't change after it is sent."}>
              <Select value={form.branch_id} disabled={status !== "draft"} onChange={(e) => set({ branch_id: e.target.value })}>
                <option value="">Salesperson's branch (automatic)</option>
                {openBranches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Customer's reference" hint="Optional, e.g. their enquiry or PO number">
            <Input value={form.reference} maxLength={100} onChange={(e) => set({ reference: e.target.value })} />
          </Field>
        </div>

        {form.doc_type === "proposal" && (
          <SectionsEditor sections={sections} onChange={setSections} onTerms={(t) => set({ terms: t })} />
        )}

        <div>
          <div className="mb-2 text-sm font-medium text-slate-700">{form.doc_type === "proposal" ? "Pricing" : "Lines"}</div>
          <div className="space-y-3">
            {lines.map((l, idx) => (
              <div key={l.id ?? `new-${idx}`} className="rounded-md bg-slate-50 p-3 ring-1 ring-slate-200">
                <div className="flex gap-3">
                  {form.template === "pictures" && (
                    <div className="flex w-16 shrink-0 flex-col items-center gap-1">
                      <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded bg-white ring-1 ring-slate-200">
                        {l.image_path ? (
                          <StoredImage storageKey={l.image_path} className={`h-full w-full object-contain ${l.show_image ? "" : "opacity-30"}`} />
                        ) : (
                          <span className="px-1 text-center text-[10px] leading-tight text-slate-400">No picture</span>
                        )}
                      </div>
                      {l.image_path && (
                        <label className="flex items-center gap-1 text-[11px] text-slate-500">
                          <input type="checkbox" checked={l.show_image} onChange={(e) => setLine(idx, { show_image: e.target.checked })} /> Show
                        </label>
                      )}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="grid gap-2 sm:grid-cols-6">
                    <div className="sm:col-span-4">
                      <Input placeholder="Item name" value={l.name} onChange={(e) => setLine(idx, { name: e.target.value })} />
                    </div>
                    <div className="sm:col-span-2">
                      <Input placeholder="HSN/SAC" value={l.hsn_sac} onChange={(e) => setLine(idx, { hsn_sac: e.target.value })} />
                    </div>
                    <div className="sm:col-span-6">
                      <Textarea rows={2} placeholder="Details (size, colour, material…), one per line" value={l.details} onChange={(e) => setLine(idx, { details: e.target.value })} />
                    </div>
                    </div>
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-[4.5rem_4.5rem_minmax(7rem,1fr)_4.5rem_4.5rem_minmax(6rem,auto)]">
                    <label className="text-xs text-slate-500">
                      Qty
                      <Input type="number" min="0.001" step="any" value={l.quantity} onChange={(e) => setLine(idx, { quantity: e.target.value })} />
                    </label>
                    <label className="text-xs text-slate-500">
                      Unit
                      <Input value={l.unit} maxLength={20} placeholder="Nos" onChange={(e) => setLine(idx, { unit: e.target.value })} />
                    </label>
                    <label className="text-xs text-slate-500">
                      Rate ₹ (before GST)
                      <Input type="number" min="0" step="0.01" value={l.rate} onChange={(e) => setLine(idx, { rate: e.target.value })} />
                    </label>
                    <label className="text-xs text-slate-500">
                      Disc %
                      <Input type="number" min="0" max="100" step="0.01" value={l.discount_percent} onChange={(e) => setLine(idx, { discount_percent: e.target.value })} />
                    </label>
                    <label className="text-xs text-slate-500">
                      GST %
                      <Input type="number" min="0" max="100" step="0.01" value={l.tax_rate} onChange={(e) => setLine(idx, { tax_rate: e.target.value })} />
                    </label>
                    <div className="flex flex-col justify-end pb-2 text-right text-sm">
                      <span className="text-xs text-slate-500">Amount</span>
                      <span className="font-medium tabular-nums">{inr(totals.amounts[idx])}</span>
                    </div>
                </div>
                <div className="mt-2 flex justify-end gap-3 text-xs">
                  {idx > 0 && <button type="button" className="text-slate-500 hover:underline" onClick={() => move(idx, -1)}>Move up</button>}
                  {idx < lines.length - 1 && <button type="button" className="text-slate-500 hover:underline" onClick={() => move(idx, 1)}>Move down</button>}
                  {lines.length > 1 && (
                    <button type="button" className="text-red-600 hover:underline" onClick={() => setLines(lines.filter((_, i) => i !== idx))}>
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => setLines([...lines, blankLine()])}>+ Add line</Button>
            <Button type="button" variant="secondary" onClick={() => setPicking(true)}>+ Add from products</Button>
          </div>
          {picking && <ProductPicker onPick={addProducts} onClose={() => setPicking(false)} />}
        </div>

        <div className="space-y-4">
          <div className="space-y-3">
            <Field label="Overall discount (before GST)">
              <div className="flex max-w-xs gap-2">
                <Select className="w-24" value={form.discount_type} onChange={(e) => set({ discount_type: e.target.value })} aria-label="Discount type">
                  <option value="amount">₹</option>
                  <option value="percent">%</option>
                </Select>
                <Input type="number" min="0" step="0.01" value={form.discount_value} onChange={(e) => set({ discount_value: e.target.value })} />
              </div>
            </Field>
            <div>
              <div className="mb-1 text-sm font-medium text-slate-700">Other charges</div>
              {extra.map((c, i) => (
                <div key={i} className="mb-2 grid grid-cols-[minmax(0,1fr)_6.5rem_5rem_auto] items-center gap-2">
                  <Input placeholder="e.g. Transport" value={c.label} onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                  <Input type="number" min="0" step="0.01" placeholder="₹" value={c.amount} onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
                  <Input type="number" min="0" max="100" step="0.01" placeholder="GST %" value={c.tax_rate} onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, tax_rate: e.target.value } : x)))} />
                  <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => setExtra(extra.filter((_, j) => j !== i))}>Remove</button>
                </div>
              ))}
              <button type="button" className="text-sm font-medium text-brand-600 hover:underline" onClick={() => setExtra([...extra, { label: "", amount: "", tax_rate: gstOn ? "18" : "0" }])}>
                + Add charge (transport, installation…)
              </button>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.round_off} onChange={(e) => set({ round_off: e.target.checked })} /> Round off the total to the nearest rupee
            </label>
          </div>
          <div className="ml-auto max-w-xs space-y-1 text-sm">
            <Row label="Subtotal" value={inr(totals.subtotal)} />
            {totals.discount > 0 && <Row label="Discount" value={`− ${inr(totals.discount)}`} />}
            {totals.chargesTotal > 0 && <Row label="Charges" value={inr(totals.chargesTotal)} />}
            <Row label="GST" value={inr(totals.tax)} />
            {totals.roundOff !== 0 && <Row label="Round off" value={inr(totals.roundOff)} />}
            <div className="flex justify-between border-t border-slate-200 pt-1 text-base font-semibold">
              <span>Total</span>
              <span className="tabular-nums">{inr(totals.total)}</span>
            </div>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Terms & conditions">
            <Textarea rows={4} value={form.terms} onChange={(e) => set({ terms: e.target.value })} placeholder="e.g. 50% advance. Delivery in 10 days. 1 year warranty." />
          </Field>
          <Field label="Notes for the customer">
            <Textarea rows={4} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Internal note" hint="Only your team sees this. Not printed.">
              <Textarea rows={2} value={form.internal_note} onChange={(e) => set({ internal_note: e.target.value })} />
            </Field>
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
          {status === "draft" ? (
            <>
              <Button type="submit" variant="secondary" disabled={busy}>Save as draft</Button>
              <Button type="button" disabled={busy} onClick={() => save(true)}>Save and mark as sent</Button>
            </>
          ) : (
            <Button type="submit" disabled={busy}>Save changes</Button>
          )}
        </div>
      </form>
    </Drawer>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-slate-500">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}
