import { useEffect, useState, type ReactNode } from "react";
import { supabase, type Tables } from "../../../lib/supabase";
import { useWorkspace } from "../../../lib/workspace";
import { useAuth } from "../../../lib/auth";
import { useMembers, nameOf } from "../../../lib/members";
import { Attachments, StoredImage } from "../../../components/Files";
import { MODE_LABEL, date, inr } from "../../../lib/format";
import { Alert, Badge, Button, Drawer, Empty, Field, Input, Spinner } from "../../../components/ui";
import { balanceText, ReceiptModal, RefundModal, StatementModal, useClientBalance } from "../payments/shared";
import { platformLabel } from "./platforms";
import { Link } from "react-router";
import { STAGE_LABEL } from "../leads/leadShared";

type Client = Tables<"clients">;
type Tab = "details" | "history" | "work" | "invoices" | "adfunds" | "leads";

export default function ClientDrawer({ client, onClose, onEdit }: { client: Client; onClose: () => void; onEdit?: () => void }) {
  const { hasModule, isAdmin: admin, role } = useWorkspace();
  // The Super Admin's read-only support view (role null) may see admin-only data too.
  const isAdmin = admin || role === null;
  const tabs: [Tab, string][] = [["details", "Details"], ["history", "History"]];
  if (hasModule("work")) tabs.push(["work", "Work"]);
  if (hasModule("invoicing") && isAdmin) tabs.push(["invoices", "Invoices & payments"]);
  if (hasModule("ad_funds") && isAdmin && client.is_dm_client) tabs.push(["adfunds", "Ad spend"]);
  if (hasModule("leads")) tabs.push(["leads", "Leads"]);
  const [tab, setTab] = useState<Tab>("details");

  return (
    <Drawer title={client.company_name} onClose={onClose}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {client.logo_path && (
          <StoredImage storageKey={client.logo_path} alt="" className="h-10 w-10 rounded-md object-cover ring-1 ring-slate-200" />
        )}
        <Badge tone={client.status === "active" ? "bg-green-100 text-green-700" : undefined}>
          {client.status === "active" ? "Active" : "Inactive"}
        </Badge>
        {client.is_dm_client && <Badge tone="bg-brand-100 text-brand-700">Digital marketing</Badge>}
        {onEdit && (
          <Button variant="secondary" className="ml-auto" onClick={onEdit}>Edit</Button>
        )}
      </div>

      <div className="mb-4 flex flex-wrap gap-1 border-b border-slate-200">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${
              tab === key ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "details" && (
        <>
          <Details client={client} />
          <div className="mt-5 border-t border-slate-100 pt-4">
            <ClientFiles clientId={client.id} />
          </div>
        </>
      )}
      {tab === "history" && <HistoryTab client={client} isAdmin={isAdmin} />}
      {tab === "work" && <WorkTab clientId={client.id} />}
      {tab === "invoices" && <InvoicesTab client={client} />}
      {tab === "adfunds" && <AdFundsTab client={client} />}
      {tab === "leads" && <LeadsTab clientId={client.id} />}
    </Drawer>
  );
}

function ClientFiles({ clientId }: { clientId: string }) {
  const { workspace, canWrite, isAdmin } = useWorkspace();
  const { session } = useAuth();
  const me = session?.user.id;
  return (
    <Attachments
      workspaceId={workspace.id}
      entityType="client"
      entityId={clientId}
      canUpload={canWrite}
      canDelete={(f) => canWrite && (f.uploaded_by === me || isAdmin)}
    />
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-2 py-1.5 text-sm">
      <dt className="text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words">{children || <span className="text-slate-400">—</span>}</dd>
    </div>
  );
}

function Details({ client: c }: { client: Client }) {
  const site = c.website ? (/^https?:\/\//.test(c.website) ? c.website : `https://${c.website}`) : "";
  return (
    <dl className="divide-y divide-slate-100">
      <Row label="Contact">{c.contact_person}</Row>
      <Row label="Phone">{c.phone && <a className="text-brand-600" href={`tel:${c.phone}`}>{c.phone}</a>}</Row>
      <Row label="Email">{c.email && <a className="text-brand-600" href={`mailto:${c.email}`}>{c.email}</a>}</Row>
      <Row label="Website">{site && <a className="text-brand-600" href={site} target="_blank" rel="noreferrer">{c.website}</a>}</Row>
      <Row label="Address"><span className="whitespace-pre-line">{c.address}</span></Row>
      <Row label="GSTIN">{c.gstin}</Row>
      {c.name_ml && <Row label="Name (Malayalam)"><span lang="ml">{c.name_ml}</span></Row>}
      <Row label="WhatsApp">{c.whatsapp && <a className="text-brand-600" href={`https://wa.me/${c.whatsapp.replace(/\D/g, "").replace(/^(\d{10})$/, "91$1")}`} target="_blank" rel="noreferrer">{c.whatsapp}</a>}</Row>
      <Row label="Place">{[c.locality, c.district, c.pincode].filter(Boolean).join(", ")}</Row>
      <Row label="Industry">{c.industry}</Row>
      <Row label="Salesperson"><Salesperson id={c.assigned_to} /></Row>
      {c.is_dm_client && (
        <>
          <Row label="Monthly ad target">{inr(c.monthly_ad_target)}</Row>
          <Row label="Ad platforms">{c.ad_platforms.map(platformLabel).join(", ")}</Row>
        </>
      )}
      <Row label="Notes"><span className="whitespace-pre-line">{c.notes}</span></Row>
      <Row label="Added on">{date(c.created_at)}</Row>
    </dl>
  );
}

// Small hook: run a query once for this tab and hold its result.
function useOnce<T>(fn: () => PromiseLike<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    let cancelled = false;
    setData(null);
    Promise.resolve(fn()).then((d) => !cancelled && setData(d));
    return () => {
      cancelled = true;
    };
  }, deps);
  return data;
}

const WORK_STATUS: Record<string, [string, string]> = {
  backlog: ["Backlog", "bg-slate-100 text-slate-700"],
  in_progress: ["In progress", "bg-sky-100 text-sky-700"],
  under_review: ["Under review", "bg-amber-100 text-amber-800"],
  completed: ["Completed", "bg-green-100 text-green-700"],
};

function WorkTab({ clientId }: { clientId: string }) {
  const { workspace } = useWorkspace();
  const people = useMembers(workspace.id);
  const rows = useOnce(async () => {
    const { data } = await supabase
      .from("work_items")
      .select("id, title, status, priority, due_date, work_item_assignees(user_id)")
      .eq("workspace_id", workspace.id)
      .eq("client_id", clientId)
      .order("created_at", { ascending: false })
      .limit(100);
    return data ?? [];
  }, [workspace.id, clientId]);
  if (!rows) return <Spinner />;
  if (rows.length === 0) return <Empty>No work items for this client yet.</Empty>;
  return (
    <ul className="divide-y divide-slate-100">
      {rows.map((w) => {
        const [label, tone] = WORK_STATUS[w.status] ?? [w.status, undefined];
        const who = w.work_item_assignees.map((a) => nameOf(people, a.user_id)).filter(Boolean).join(", ");
        return (
          <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <div className="min-w-0">
              <div className="text-sm font-medium">{w.title}</div>
              <div className="text-xs text-slate-500">
                <span className="capitalize">{w.priority}</span> priority
                {w.due_date && ` · due ${date(w.due_date)}`}
                {who && ` · ${who}`}
              </div>
            </div>
            <Badge tone={tone}>{label}</Badge>
          </li>
        );
      })}
    </ul>
  );
}

const INVOICE_STATUS: Record<string, [string, string]> = {
  draft: ["Draft", "bg-slate-100 text-slate-700"],
  pending: ["Pending", "bg-amber-100 text-amber-800"],
  overdue: ["Overdue", "bg-red-100 text-red-700"],
  partial: ["Partly paid", "bg-sky-100 text-sky-800"],
  issued: ["Credit note", "bg-violet-100 text-violet-800"],
  paid: ["Paid", "bg-green-100 text-green-700"],
  cancelled: ["Cancelled", "bg-slate-100 text-slate-500"],
};

function AccountBox({ client }: { client: Client }) {
  const { workspace, canWrite, isAdmin } = useWorkspace();
  const [version, setVersion] = useState(0);
  const bal = useClientBalance(client.id, version);
  const [modal, setModal] = useState<"" | "receive" | "refund" | "statement" | "terms">("");
  const [settings, setSettings] = useState<Tables<"workspace_settings"> | null>(null);
  const [terms, setTerms] = useState({
    opening_balance: String(client.opening_balance ?? 0),
    opening_balance_date: client.opening_balance_date ?? "",
    credit_limit: client.credit_limit == null ? "" : String(client.credit_limit),
    credit_days: client.credit_days == null ? "" : String(client.credit_days),
  });
  const [error, setError] = useState("");
  useEffect(() => {
    supabase.from("workspace_settings").select("*").eq("workspace_id", workspace.id).maybeSingle().then(({ data }) => setSettings(data));
  }, [workspace.id]);
  const can = canWrite && isAdmin;
  const done = () => {
    setModal("");
    setVersion((v) => v + 1);
  };
  async function saveTerms() {
    setError("");
    const { error } = await supabase
      .from("clients")
      .update({
        opening_balance: Number(terms.opening_balance) || 0,
        opening_balance_date: terms.opening_balance_date || null,
        credit_limit: terms.credit_limit === "" ? null : Number(terms.credit_limit),
        credit_days: terms.credit_days === "" ? null : Number(terms.credit_days),
      })
      .eq("workspace_id", workspace.id)
      .eq("id", client.id);
    if (error) return setError(error.message);
    done();
  }
  const balance = Number(bal?.balance ?? 0);
  const over = bal?.credit_limit != null && balance > Number(bal.credit_limit);
  return (
    <section className="space-y-3 rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200">
      {error && <Alert>{error}</Alert>}
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Account balance" value={balanceText(balance)} tone={balance > 0 ? "text-red-600" : balance < 0 ? "text-emerald-700" : undefined} />
        <Stat label="Advance to use" value={inr(bal?.advance ?? 0)} />
        <Stat label="Opening balance" value={inr(bal?.opening_balance ?? 0)} />
      </div>
      <div className="text-xs text-slate-500">
        {bal?.credit_days != null && `Credit ${bal.credit_days} days · `}
        {bal?.credit_limit != null && `Credit limit ${inr(bal.credit_limit)}`}
        {over && <span className="text-red-600"> · over the limit</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        {can && <Button onClick={() => setModal("receive")}>Receive payment</Button>}
        {can && <Button variant="secondary" onClick={() => setModal("refund")}>Refund</Button>}
        <Button variant="secondary" onClick={() => setModal("statement")}>Statement</Button>
        {can && <Button variant="secondary" onClick={() => setModal(modal === "terms" ? "" : "terms")}>Opening balance & credit</Button>}
      </div>
      {modal === "terms" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Opening balance they owe (₹)" hint="Money owed from before you started using IWILLCRM. Advance they paid before? Record it as a receipt instead.">
            <Input type="number" min="0" step="0.01" value={terms.opening_balance} onChange={(e) => setTerms({ ...terms, opening_balance: e.target.value })} />
          </Field>
          <Field label="As on date">
            <Input type="date" value={terms.opening_balance_date} onChange={(e) => setTerms({ ...terms, opening_balance_date: e.target.value })} />
          </Field>
          <Field label="Credit limit (₹)" hint="Leave empty for no limit.">
            <Input type="number" min="0" step="1" value={terms.credit_limit} onChange={(e) => setTerms({ ...terms, credit_limit: e.target.value })} />
          </Field>
          <Field label="Credit days" hint="New invoices for this client get this many days to pay.">
            <Input type="number" min="0" max="365" value={terms.credit_days} onChange={(e) => setTerms({ ...terms, credit_days: e.target.value })} />
          </Field>
          <div className="flex gap-2 sm:col-span-2">
            <Button onClick={saveTerms}>Save</Button>
            <Button variant="secondary" onClick={() => setModal("")}>Cancel</Button>
          </div>
        </div>
      )}
      {modal === "receive" && <ReceiptModal clients={[client]} clientId={client.id} onClose={() => setModal("")} onSaved={done} />}
      {modal === "refund" && <RefundModal clients={[client]} clientId={client.id} onClose={() => setModal("")} onSaved={done} />}
      {modal === "statement" && <StatementModal client={client} settings={settings} onClose={() => setModal("")} />}
    </section>
  );
}

function InvoicesTab({ client }: { client: Client }) {
  const clientId = client.id;
  const { workspace } = useWorkspace();
  const data = useOnce(async () => {
    const { data: inv } = await supabase
      .from("invoices_with_status")
      .select("id, invoice_number, issue_date, due_date, total, amount_paid, balance_due, display_status, doc_kind")
      .eq("workspace_id", workspace.id)
      .eq("client_id", clientId)
      .order("issue_date", { ascending: false })
      .limit(100);
    const ids = (inv ?? []).map((i) => i.id!).filter(Boolean);
    const { data: pay } = ids.length
      ? await supabase
          .from("invoice_payments")
          .select("id, invoice_id, amount, paid_on, method, reference_no")
          .eq("workspace_id", workspace.id)
          .in("invoice_id", ids)
          .order("paid_on", { ascending: false })
      : { data: [] };
    return { inv: inv ?? [], pay: pay ?? [] };
  }, [workspace.id, clientId]);
  if (!data) return <Spinner />;
  const live = data.inv.filter((i) => i.display_status !== "cancelled" && i.display_status !== "draft");
  // Credit notes take their value off what was billed.
  const billed = live.reduce((s, i) => s + (i.doc_kind === "credit_note" ? -1 : 1) * Number(i.total ?? 0), 0);
  const paid = live.reduce((s, i) => s + Number(i.amount_paid ?? 0), 0);
  const due = live.reduce((s, i) => s + Number(i.balance_due ?? 0), 0);
  const numberOf = (id: string) => data.inv.find((i) => i.id === id)?.invoice_number ?? "Draft";

  return (
    <div className="space-y-5">
      <AccountBox client={client} />
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Billed" value={inr(billed)} />
        <Stat label="Received" value={inr(paid)} />
        <Stat label="Outstanding" value={inr(due)} tone={due > 0 ? "text-red-600" : undefined} />
      </div>

      <section>
        <h3 className="mb-2 text-sm font-semibold">Invoices</h3>
        {data.inv.length === 0 ? (
          <Empty>No invoices for this client yet.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-500">
                <tr>
                  <th className="py-1 pr-2 font-medium">Number</th>
                  <th className="py-1 pr-2 font-medium">Issued</th>
                  <th className="py-1 pr-2 font-medium">Due</th>
                  <th className="py-1 pr-2 text-right font-medium">Total</th>
                  <th className="py-1 pr-2 text-right font-medium">Balance</th>
                  <th className="py-1 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.inv.map((i) => {
                  const [label, tone] = INVOICE_STATUS[i.display_status ?? ""] ?? [i.display_status ?? "", undefined];
                  return (
                    <tr key={i.id}>
                      <td className="py-2 pr-2 font-medium whitespace-nowrap">{i.invoice_number || "Draft"}</td>
                      <td className="py-2 pr-2 whitespace-nowrap">{date(i.issue_date)}</td>
                      <td className="py-2 pr-2 whitespace-nowrap">{date(i.due_date)}</td>
                      <td className="py-2 pr-2 text-right whitespace-nowrap">{inr(i.total)}</td>
                      <td className="py-2 pr-2 text-right whitespace-nowrap">{inr(i.balance_due)}</td>
                      <td className="py-2"><Badge tone={tone}>{label}</Badge></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-sm font-semibold">Payment history</h3>
        {data.pay.length === 0 ? (
          <Empty>No payments recorded yet.</Empty>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {data.pay.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <div className="font-medium">{inr(p.amount)}</div>
                  <div className="text-xs text-slate-500">
                    {date(p.paid_on)} · {MODE_LABEL[p.method]}
                    {p.reference_no && ` · Ref ${p.reference_no}`}
                  </div>
                </div>
                <span className="text-xs text-slate-500">{numberOf(p.invoice_id)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const PAYER_LABEL: Record<string, string> = {
  company: "Company",
  personal: "Personal",
  client: "Client paid directly",
  unused_fund: "From unused fund",
};

function AdFundsTab({ client }: { client: Client }) {
  const { workspace } = useWorkspace();
  const rows = useOnce(async () => {
    const { data } = await supabase
      .from("ad_fund_uploads")
      .select("amount, platform, payer_type, upload_date")
      .eq("workspace_id", workspace.id)
      .eq("client_id", client.id);
    return data ?? [];
  }, [workspace.id, client.id]);
  if (!rows) return <Spinner />;

  const now = new Date();
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const nextMonthStart = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-01`;
  const total = rows.reduce((s, r) => s + Number(r.amount), 0);
  const thisMonth = rows.filter((r) => r.upload_date >= monthStart && r.upload_date < nextMonthStart).reduce((s, r) => s + Number(r.amount), 0);
  const group = (key: "platform" | "payer_type") => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r[key], (m.get(r[key]) ?? 0) + Number(r.amount));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const target = Number(client.monthly_ad_target || 0);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Stat label="Spent this month" value={inr(thisMonth)} />
        <Stat label="Monthly target" value={target ? inr(target) : "Not set"} />
        <Stat label="Spent in total" value={inr(total)} />
      </div>
      {target > 0 && (
        <div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full ${thisMonth > target ? "bg-red-500" : "bg-brand-500"}`}
              style={{ width: `${Math.min(100, (thisMonth / target) * 100)}%` }}
            />
          </div>
          <p className="mt-1 text-xs text-slate-500">{Math.round((thisMonth / target) * 100)}% of this month's target used.</p>
        </div>
      )}
      {rows.length === 0 ? (
        <Empty>No ad spend recorded for this client yet.</Empty>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Breakdown title="By platform" rows={group("platform").map(([k, v]) => [platformLabel(k), v])} />
          <Breakdown title="Who paid" rows={group("payer_type").map(([k, v]) => [PAYER_LABEL[k] ?? k, v])} />
        </div>
      )}
    </div>
  );
}

function Breakdown({ title, rows }: { title: string; rows: [string, number][] }) {
  return (
    <section>
      <h3 className="mb-1 text-sm font-semibold">{title}</h3>
      <ul className="divide-y divide-slate-100 text-sm">
        {rows.map(([k, v]) => (
          <li key={k} className="flex justify-between py-1.5">
            <span>{k}</span>
            <span>{inr(v)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}


function LeadsTab({ clientId }: { clientId: string }) {
  const { workspace } = useWorkspace();
  const rows = useOnce(async () => {
    const { data } = await supabase
      .from("leads")
      .select("id, name, source, stage, value, created_at")
      .eq("workspace_id", workspace.id)
      .eq("converted_client_id", clientId)
      .order("created_at", { ascending: false })
      .limit(50);
    return data ?? [];
  }, [workspace.id, clientId]);
  if (!rows) return <Spinner />;
  if (rows.length === 0) return <Empty>No leads have been converted into this client.</Empty>;
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {rows.map((l) => (
        <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <div>
            <div className="font-medium">{l.name}</div>
            <div className="text-xs text-slate-500">
              {l.source} · added {date(l.created_at)}
              {l.value != null && ` · ${inr(l.value)}`}
            </div>
          </div>
          <Badge>{(STAGE_LABEL as Record<string, string>)[l.stage] ?? l.stage}</Badge>
        </li>
      ))}
    </ul>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-md bg-slate-50 p-3 ring-1 ring-slate-200">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-0.5 text-base font-semibold ${tone ?? ""}`}>{value}</div>
    </div>
  );
}

function Salesperson({ id }: { id: string | null }) {
  const { workspace } = useWorkspace();
  const people = useMembers(workspace.id);
  return <>{id ? nameOf(people, id) : ""}</>;
}

type HistoryItem = { at: string; kind: string; text: string; to?: string };

const ACT_LABEL: Record<string, string> = { remark: "Remark", call: "Call", whatsapp: "WhatsApp", meeting: "Meeting" };

// Everything that happened with this customer, newest first: lead timeline, chats, estimates, invoices, payments and files.
function HistoryTab({ client, isAdmin }: { client: Client; isAdmin: boolean }) {
  const { workspace, hasModule } = useWorkspace();
  const people = useMembers(workspace.id);
  const base = `/w/${workspace.slug}`;
  const items = useOnce(async () => {
    const ws = workspace.id;
    const out: HistoryItem[] = [{ at: client.created_at, kind: "Client", text: "Added as a client" }];
    const { data: leads } = hasModule("leads")
      ? await supabase.from("leads").select("id, name, created_at").eq("workspace_id", ws).eq("converted_client_id", client.id)
      : { data: [] };
    const leadIds = (leads ?? []).map((l) => l.id);
    const leadName = Object.fromEntries((leads ?? []).map((l) => [l.id, l.name]));
    const none = Promise.resolve({ data: [] as never[] });
    const [acts, chats, quotes, invoices, receipts, files] = await Promise.all([
      leadIds.length ? supabase.from("lead_activities").select("lead_id, kind, body, outcome, details, created_by, created_at").eq("workspace_id", ws).in("lead_id", leadIds).order("created_at", { ascending: false }).limit(300) : none,
      leadIds.length ? supabase.from("wa_chats").select("id, lead_id, last_message_at, last_message_preview").eq("workspace_id", ws).in("lead_id", leadIds) : none,
      hasModule("invoicing") ? supabase.from("quotes").select("id, doc_type, number, title, status, total, created_at").eq("workspace_id", ws).eq("client_id", client.id) : none,
      hasModule("invoicing") && isAdmin ? supabase.from("invoices").select("id, doc_kind, invoice_number, status, total, issue_date, created_at").eq("workspace_id", ws).eq("client_id", client.id) : none,
      hasModule("invoicing") && isAdmin ? supabase.from("receipts").select("id, kind, number, amount, method, received_on, created_at").eq("workspace_id", ws).eq("client_id", client.id) : none,
      supabase.from("files").select("id, file_name, created_at").eq("workspace_id", ws).eq("entity_type", "client").eq("entity_id", client.id),
    ]);
    for (const l of leads ?? []) out.push({ at: l.created_at, kind: "Lead", text: `Lead "${l.name}" came in`, to: `${base}/leads?open=${l.id}` });
    for (const a of acts.data ?? []) {
      if (a.kind === "created") continue;
      const who = a.created_by ? nameOf(people, a.created_by) : "";
      const d = (a.details && typeof a.details === "object" && !Array.isArray(a.details) ? a.details : {}) as Record<string, unknown>;
      let text = ACT_LABEL[a.kind] ? `${ACT_LABEL[a.kind]}${a.outcome ? ` (${String(a.outcome).replace(/_/g, " ")})` : ""}${a.body ? `: ${a.body}` : ""}` : "";
      if (a.kind === "stage") text = `Lead moved to ${STAGE_LABEL[d.to as keyof typeof STAGE_LABEL] ?? String(d.to)}`;
      if (a.kind === "converted") text = "Lead became a client";
      if (!text) continue;
      out.push({ at: a.created_at, kind: "Lead", text: `${text}${who ? ` · ${who}` : ""}${leadIds.length > 1 ? ` · ${leadName[a.lead_id]}` : ""}`, to: `${base}/leads?open=${a.lead_id}` });
    }
    for (const c of chats.data ?? []) if (c.last_message_at) out.push({ at: c.last_message_at, kind: "WhatsApp", text: `Last WhatsApp message: ${c.last_message_preview ?? ""}`, to: `${base}/whatsapp?chat=${c.id}` });
    for (const q of quotes.data ?? []) out.push({ at: q.created_at, kind: q.doc_type === "proforma" ? "Pro forma" : "Estimate", text: `${q.number ?? "Draft"}${q.title ? ` · ${q.title}` : ""} · ${inr(q.total)} · ${q.status}`, to: `${base}/estimates?open=${q.id}` });
    for (const i of invoices.data ?? []) out.push({ at: i.created_at, kind: i.doc_kind === "credit_note" ? "Credit note" : i.doc_kind === "debit_note" ? "Debit note" : "Invoice", text: `${i.invoice_number} · ${inr(i.total)} · ${i.status}`, to: `${base}/invoices?open=${i.id}` });
    for (const r of receipts.data ?? []) out.push({ at: r.created_at, kind: r.kind === "refund" ? "Refund" : "Payment", text: `${r.number ?? ""} · ${inr(r.amount)} by ${MODE_LABEL[r.method] ?? r.method} on ${date(r.received_on)}`, to: `${base}/payments` });
    for (const f of files.data ?? []) out.push({ at: f.created_at, kind: "File", text: f.file_name });
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }, [workspace.id, client.id, people.length]);
  if (!items) return <Spinner />;
  return (
    <ol className="space-y-2">
      {items.map((it, i) => (
        <li key={i} className="grid grid-cols-[6.5rem_1fr] gap-2 text-sm">
          <span className="text-xs text-slate-500">{date(it.at)}</span>
          <span className="min-w-0 break-words">
            <Badge>{it.kind}</Badge>{" "}
            {it.to ? <Link className="hover:underline" to={it.to}>{it.text}</Link> : it.text}
          </span>
        </li>
      ))}
    </ol>
  );
}
