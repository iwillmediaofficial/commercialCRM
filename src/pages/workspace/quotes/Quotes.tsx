import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router";
import { supabase } from "../../../lib/supabase";
import { useWorkspace } from "../../../lib/workspace";
import { useLiveTable } from "../../../lib/realtime";
import { useMembers, nameOf } from "../../../lib/members";
import { useBranches } from "../../../lib/branches";
import { useGstStates } from "../../../lib/gst";
import { useFileUrl } from "../../../lib/files";
import { date, downloadCsv, inr } from "../../../lib/format";
import { Alert, Button, Card, Empty, Input, Modal, Select, Spinner, Textarea } from "../../../components/ui";
import { monthStart, Stat, todayIso, useBillingBasics } from "../invoices/shared";
import { waLink } from "../leads/followUp";
import { QuoteEditor, type EditorStart } from "./QuoteEditor";
import {
  DOC_LABEL,
  partyOf,
  QUOTE_STATUS,
  QUOTE_STATUS_LABEL,
  QuoteDocument,
  QuoteStatusBadge,
  quoteNo,
  shareText,
  type Quote,
  type QuoteItem,
  type QuoteLead,
} from "./shared";

export default function Quotes() {
  const { hasModule } = useWorkspace();
  if (!hasModule("invoicing"))
    return (
      <Card title="Estimates">
        <p className="text-sm text-slate-500">Estimates are part of invoicing, which is not in your current plan.</p>
      </Card>
    );
  return <QuoteList />;
}

function useQuoteLeads(workspaceId: string) {
  const [leads, setLeads] = useState<QuoteLead[]>([]);
  useEffect(() => {
    let live = true;
    supabase
      .from("leads")
      .select("id, name, company, phone, email, converted_client_id")
      .eq("workspace_id", workspaceId)
      .order("updated_at", { ascending: false })
      .limit(3000)
      .then(({ data }) => live && setLeads(data ?? []));
    return () => {
      live = false;
    };
  }, [workspaceId]);
  return leads;
}

function QuoteList() {
  const { workspace, canWrite } = useWorkspace();
  const { settings, clients, loaded } = useBillingBasics();
  const leads = useQuoteLeads(workspace.id);
  const people = useMembers(workspace.id);
  const [rows, setRows] = useState<Quote[] | null>(null);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState({ type: "", status: "", q: "" });
  const [viewing, setViewing] = useState<string | null>(null);
  const [creating, setCreating] = useState<EditorStart | null>(null);
  const [params, setParams] = useSearchParams();

  // ?open=<id>, or ?new=1 (&lead=<id> / &client=<id>) from the lead panel or client page.
  const openId = params.get("open");
  const wantsNew = params.get("new") === "1";
  useEffect(() => {
    if (!openId && !wantsNew) return;
    if (wantsNew && !loaded) return;
    if (openId) setViewing(openId);
    if (wantsNew && canWrite) setCreating({ leadId: params.get("lead") ?? undefined, clientId: params.get("client") ?? undefined });
    setParams(
      (p) => {
        ["open", "new", "lead", "client"].forEach((k) => p.delete(k));
        return p;
      },
      { replace: true },
    );
  }, [openId, wantsNew, canWrite, loaded, params, setParams]);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("quotes")
      .select("*")
      .eq("workspace_id", workspace.id)
      .order("issue_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(2000);
    if (error) setError(error.message);
    setRows(data ?? []);
  }, [workspace.id]);
  useEffect(() => {
    load();
  }, [load]);
  useLiveTable("quotes", `workspace_id=eq.${workspace.id}`, load);

  const partyName = (q: Quote) => partyOf(q, clients, leads)?.name ?? "";
  const shown = (rows ?? []).filter((r) => {
    const s = filters.q.trim().toLowerCase();
    return (
      (!filters.type || r.doc_type === filters.type) &&
      (!filters.status || r.status === filters.status) &&
      (!s || [r.number, r.title, r.reference, partyName(r)].some((v) => v?.toLowerCase().includes(s)))
    );
  });

  const stats = useMemo(() => {
    const m = monthStart(todayIso());
    let open = 0;
    let openCount = 0;
    let won = 0;
    let decided = 0;
    let accepted = 0;
    for (const r of rows ?? []) {
      if (r.status === "sent") {
        open += Number(r.total);
        openCount++;
      }
      if (r.status === "accepted" && (r.decided_at ?? "").slice(0, 10) >= m) won += Number(r.total);
      if (r.status === "accepted" || r.status === "declined" || r.status === "expired") decided++;
      if (r.status === "accepted") accepted++;
    }
    return { open, openCount, won, rate: decided ? Math.round((accepted / decided) * 100) : null };
  }, [rows]);

  function exportCsv() {
    downloadCsv(
      "estimates.csv",
      ["Type", "Number", "Date", "Valid until", "Customer", "Title", "Salesperson", "Status", "Taxable", "GST", "Total"],
      shown.map((r) => [
        DOC_LABEL[r.doc_type],
        quoteNo(r),
        r.issue_date,
        r.valid_until,
        partyName(r),
        r.title,
        nameOf(people, r.assigned_to),
        QUOTE_STATUS_LABEL[r.status],
        r.taxable_total,
        r.tax_total,
        r.total,
      ]),
    );
  }

  return (
    <>
      {error && <Alert>{error}</Alert>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Stat label={`Waiting for an answer (${stats.openCount})`} value={inr(stats.open)} />
        <Stat label="Accepted this month" value={inr(stats.won)} tone="text-green-700" />
        <Stat label="Accepted rate" value={stats.rate === null ? "–" : `${stats.rate}%`} />
      </div>

      <Card
        title="Estimates & pro forma"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={exportCsv} disabled={!shown.length}>Export CSV</Button>
            {canWrite && (
              <>
                <Button variant="secondary" onClick={() => setCreating({ docType: "proforma" })} disabled={!loaded}>New pro forma</Button>
                <Button onClick={() => setCreating({})} disabled={!loaded}>New estimate</Button>
              </>
            )}
          </div>
        }
      >
        <div className="mb-4 grid gap-2 sm:grid-cols-3">
          <Input placeholder="Search number, customer or title" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
          <Select value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })} aria-label="Type">
            <option value="">Estimates and pro forma</option>
            <option value="estimate">Estimates only</option>
            <option value="proforma">Pro forma only</option>
          </Select>
          <Select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} aria-label="Status">
            <option value="">All statuses</option>
            {QUOTE_STATUS.map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </Select>
        </div>

        {rows === null ? (
          <Spinner />
        ) : shown.length === 0 ? (
          <Empty>{rows.length ? "Nothing matches these filters." : "No estimates yet. Make one with New estimate, or from a lead."}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2">Number</th>
                  <th className="py-2">Customer</th>
                  <th className="py-2">Date</th>
                  <th className="py-2">Valid until</th>
                  <th className="py-2">Salesperson</th>
                  <th className="py-2 text-right">Total</th>
                  <th className="py-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((r) => (
                  <tr key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setViewing(r.id)}>
                    <td className="py-2">
                      <div className="font-medium">{quoteNo(r)}</div>
                      <div className="text-xs text-slate-500">{DOC_LABEL[r.doc_type]}</div>
                    </td>
                    <td className="py-2">
                      <div>{partyName(r) || "–"}</div>
                      {r.title && <div className="text-xs text-slate-500">{r.title}</div>}
                    </td>
                    <td className="py-2">{date(r.issue_date)}</td>
                    <td className="py-2">{r.valid_until ? date(r.valid_until) : "–"}</td>
                    <td className="py-2">{nameOf(people, r.assigned_to)}</td>
                    <td className="py-2 text-right tabular-nums">{inr(r.total)}</td>
                    <td className="py-2 text-right">
                      <QuoteStatusBadge status={r.status} />
                      {r.converted_invoice_id && <div className="text-xs text-slate-500">Invoiced</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {creating && (
        <QuoteEditor
          quoteId={null}
          start={creating}
          settings={settings}
          clients={clients}
          leads={leads}
          people={people}
          onClose={() => setCreating(null)}
          onSaved={(id) => {
            setCreating(null);
            load();
            setViewing(id);
          }}
        />
      )}
      {viewing && (
        <QuoteView
          quoteId={viewing}
          settings={settings}
          clients={clients}
          leads={leads}
          people={people}
          onOpen={(id) => setViewing(id)}
          onClose={() => setViewing(null)}
          onChanged={load}
        />
      )}
    </>
  );
}

const PRINT_CSS = `
#quote-print-root { display: none; }
@media print {
  @page { size: A4; margin: 10mm; }
  body > *:not(#quote-print-root) { display: none !important; }
  #quote-print-root { display: block !important; }
  #quote-print-root .quote-doc { font-size: 10.5pt; }
  #quote-print-root * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}`;

function QuoteView({
  quoteId,
  settings,
  clients,
  leads,
  people,
  onOpen,
  onClose,
  onChanged,
}: {
  quoteId: string;
  settings: ReturnType<typeof useBillingBasics>["settings"];
  clients: ReturnType<typeof useBillingBasics>["clients"];
  leads: QuoteLead[];
  people: ReturnType<typeof useMembers>;
  onOpen: (id: string) => void;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { workspace, canWrite, isAdmin } = useWorkspace();
  const states = useGstStates();
  const { branches } = useBranches(workspace.id);
  const logoUrl = useFileUrl(settings?.logo_path);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [items, setItems] = useState<QuoteItem[]>([]);
  const [mode, setMode] = useState<"view" | "edit" | "print">("view");
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [{ data: q, error: e }, { data: its }] = await Promise.all([
      supabase.from("quotes").select("*").eq("id", quoteId).single(),
      supabase.from("quote_items").select("*").eq("quote_id", quoteId).order("position"),
    ]);
    if (e) setError(e.message);
    setQuote(q);
    setItems(its ?? []);
  }, [quoteId]);
  useEffect(() => {
    setMode("view");
    setDeclining(false);
    setConfirmDelete(false);
    load();
  }, [load]);

  if (!quote)
    return (
      <Modal title="Estimate" onClose={onClose}>
        {error ? <Alert>{error}</Alert> : <Spinner />}
      </Modal>
    );

  const party = partyOf(quote, clients, leads);
  const branch = branches.find((b) => b.id === quote.branch_id) ?? null;
  const label = DOC_LABEL[quote.doc_type];
  const preparedBy = nameOf(people, quote.assigned_to);
  const docProps = { quote, items, party, settings, branch, states, preparedBy, logoUrl };
  const changed = () => {
    load();
    onChanged();
  };

  if (mode === "edit")
    return (
      <QuoteEditor
        quoteId={quote.id}
        settings={settings}
        clients={clients}
        leads={leads}
        people={people}
        onClose={() => setMode("view")}
        onSaved={() => {
          changed();
          setMode("view");
        }}
      />
    );

  if (mode === "print")
    return (
      <Modal wide title={`${label} ${quoteNo(quote)}`} onClose={() => setMode("view")}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">Use Print, then choose “Save as PDF” to get a PDF. Wait a moment for pictures to load.</p>
          <Button onClick={() => window.print()}>Print / Save PDF</Button>
        </div>
        <div className="overflow-x-auto rounded-md p-4 ring-1 ring-slate-200">
          <div className="min-w-[600px]">
            <QuoteDocument {...docProps} />
          </div>
        </div>
        {createPortal(
          <div id="quote-print-root">
            <style>{PRINT_CSS}</style>
            <QuoteDocument {...docProps} />
          </div>,
          document.body,
        )}
      </Modal>
    );

  async function run<T>(fn: () => PromiseLike<{ data: T; error: { message: string } | null }>, after?: (data: T) => void) {
    setError("");
    setBusy(true);
    const { data, error } = await fn();
    setBusy(false);
    if (error) return setError(error.message);
    changed();
    after?.(data);
  }
  const setStatus = (status: string, why?: string) =>
    run(() => supabase.rpc("set_quote_status", { p_quote: quote.id, p_status: status, p_reason: why ?? null }), () => setDeclining(false));

  const phone = party?.phone ?? null;
  const wa = waLink(phone);
  const waUrl = wa ? `${wa}${wa.includes("?") ? "&" : "?"}text=${encodeURIComponent(shareText(quote, settings?.company_name || ""))}` : null;
  const editable = canWrite && (quote.status === "draft" || quote.status === "sent");
  const lead = leads.find((l) => l.id === quote.lead_id);
  const canInvoice = isAdmin && canWrite && !quote.converted_invoice_id && (quote.status === "sent" || quote.status === "accepted");

  return (
    <Modal wide title={`${label} ${quoteNo(quote)}`} onClose={onClose}>
      <div className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="font-medium">{party?.name ?? "Customer"}</div>
            <div className="text-sm text-slate-500">
              {date(quote.issue_date)}
              {quote.valid_until && ` · Valid until ${date(quote.valid_until)}`}
              {preparedBy && ` · ${preparedBy}`}
              {quote.lead_id && (
                <>
                  {" · "}
                  <Link className="text-brand-600 hover:underline" to={`/w/${workspace.slug}/leads?open=${quote.lead_id}`}>Open lead</Link>
                </>
              )}
            </div>
          </div>
          <div className="text-right">
            <QuoteStatusBadge status={quote.status} />
            <div className="mt-1 text-lg font-semibold tabular-nums">{inr(quote.total)}</div>
          </div>
        </div>

        {quote.status === "declined" && quote.decline_reason && <Alert tone="warning">Declined: {quote.decline_reason}</Alert>}
        {quote.internal_note && <Alert tone="info">Internal note: {quote.internal_note}</Alert>}
        {quote.converted_invoice_id && (
          <Alert tone="success">
            Turned into an invoice.{" "}
            {isAdmin && <Link className="font-medium underline" to={`/w/${workspace.slug}/invoices?open=${quote.converted_invoice_id}`}>Open invoice</Link>}
          </Alert>
        )}
        {quote.proforma_id && (
          <Alert tone="info">
            A pro forma was made from this estimate.{" "}
            <button className="font-medium underline" onClick={() => onOpen(quote.proforma_id!)}>Open it</button>
          </Alert>
        )}

        <div className="max-h-[55vh] overflow-auto rounded-md p-4 ring-1 ring-slate-200">
          <div className="min-w-[600px]">
            <QuoteDocument {...docProps} />
          </div>
        </div>

        {declining && (
          <div className="space-y-2 rounded-md bg-red-50 p-3 ring-1 ring-red-200">
            <label className="text-sm font-medium text-slate-700">Why did the customer say no? (optional)</label>
            <Textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Price too high, bought elsewhere" />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setDeclining(false)}>Back</Button>
              <Button variant="danger" disabled={busy} onClick={() => setStatus("declined", reason)}>Mark as declined</Button>
            </div>
          </div>
        )}

        {quote.lead_id && !quote.client_id && !lead?.converted_client_id && isAdmin && quote.status !== "draft" && !quote.converted_invoice_id && (
          <p className="text-xs text-slate-500">To make an invoice, first turn the lead into a client from the lead's panel.</p>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
          <Button variant="secondary" onClick={() => setMode("print")}>Print / PDF</Button>
          {waUrl && quote.status !== "draft" && (
            <a href={waUrl} target="_blank" rel="noreferrer" className="rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700">
              WhatsApp
            </a>
          )}
          {editable && <Button variant="secondary" onClick={() => setMode("edit")}>Edit</Button>}
          {canWrite && (
            <Button variant="secondary" disabled={busy} onClick={() => run(() => supabase.rpc("copy_quote", { p_quote: quote.id }), (id) => id && onOpen(id))}>
              Copy
            </Button>
          )}
          {canWrite && quote.doc_type === "estimate" && !quote.proforma_id && quote.status !== "draft" && quote.status !== "declined" && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => run(() => supabase.rpc("copy_quote", { p_quote: quote.id, p_doc_type: "proforma" }), (id) => id && onOpen(id))}
            >
              Make pro forma
            </Button>
          )}
          {canWrite && quote.status === "draft" && (
            <Button disabled={busy} onClick={() => setStatus("sent")}>Mark as sent</Button>
          )}
          {canWrite && (quote.status === "sent" || quote.status === "expired") && !declining && (
            <>
              <Button variant="secondary" disabled={busy} onClick={() => setDeclining(true)}>Declined</Button>
              <Button disabled={busy} onClick={() => setStatus("accepted")}>Accepted</Button>
            </>
          )}
          {canInvoice && (
            <Button disabled={busy} onClick={() => run(() => supabase.rpc("convert_quote_to_invoice", { p_quote: quote.id }))}>Make invoice</Button>
          )}
          {canWrite && quote.status === "draft" &&
            (confirmDelete ? (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() =>
                  run(
                    () => supabase.from("quotes").delete().eq("id", quote.id),
                    () => onClose(),
                  )
                }
              >
                Yes, delete this draft
              </Button>
            ) : (
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>Delete draft</Button>
            ))}
        </div>
      </div>
    </Modal>
  );
}
