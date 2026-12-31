// Ad campaigns: the company's own campaigns, which lead source belongs to which
// campaign, the ad spend per campaign, and the Meta Ads Manager file import.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { supabase, type Tables } from "../../../lib/supabase";
import { useWorkspace } from "../../../lib/workspace";
import { useBranches } from "../../../lib/branches";
import { date, inr } from "../../../lib/format";
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, Select, Spinner, Textarea } from "../../../components/ui";
import { PLATFORMS, PLATFORM_SHORT, monthBounds, monthLabel, todayIst, useAdCampaigns, type Campaign } from "./adShared";
import { readSpendFile, type SpendFile } from "./spendParse";

type Tab = "campaigns" | "sources" | "spend" | "import";
const TABS: [Tab, string][] = [
  ["campaigns", "Campaigns"],
  ["sources", "Lead sources"],
  ["spend", "Ad spend"],
  ["import", "Import from Meta"],
];

export function friendlyError(msg: string) {
  if (/ad_spend_no_overlap|exclusion constraint/i.test(msg)) return "Spend is already entered for some of these days for this campaign. Edit that entry instead.";
  if (/ad_spend_check1|date_trunc/i.test(msg)) return "One entry can cover days in one month only. Add a separate entry for each month.";
  if (/ad_campaigns_name_uq|duplicate key/i.test(msg)) return "A campaign with this name already exists.";
  return msg;
}

export default function AdCampaigns() {
  const { workspace, isAdmin, hasModule } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([k]) => k === params.get("tab"))?.[0] ?? "campaigns") as Tab;
  const camp = useAdCampaigns(workspace.id);

  if (!hasModule("leads")) return <Card title="Ad campaigns"><p className="text-sm text-slate-500">Your plan doesn't include leads.</p></Card>;
  if (!isAdmin) return <Card title="Ad campaigns"><p className="text-sm text-slate-500">Only company owners and admins can manage ad campaigns.</p></Card>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Ad campaigns</h1>
          <p className="text-sm text-slate-500">Your own ads: which leads each campaign brought, and what you spent on it.</p>
        </div>
        <Link to={`/w/${workspace.slug}/ad-report`}><Button variant="secondary">Open the ad spend vs leads report</Button></Link>
      </div>
      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {TABS.map(([k, l]) => (
          <button
            key={k}
            onClick={() => setParams({ tab: k })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === k ? "border-brand-700 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}
          >
            {l}
          </button>
        ))}
      </div>
      {tab === "campaigns" && <CampaignsTab {...camp} />}
      {tab === "sources" && <SourcesTab campaigns={camp.campaigns} />}
      {tab === "spend" && <SpendTab campaigns={camp.campaigns} />}
      {tab === "import" && <ImportTab campaigns={camp.campaigns} reloadCampaigns={camp.reload} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------
function CampaignsTab({ campaigns, loaded, reload }: ReturnType<typeof useAdCampaigns>) {
  const { workspace, canWrite } = useWorkspace();
  const { branches } = useBranches(workspace.id);
  const [editing, setEditing] = useState<Campaign | "new" | null>(null);
  const [error, setError] = useState("");

  async function remove(c: Campaign) {
    if (!confirm(`Delete the campaign "${c.name}"?`)) return;
    setError("");
    const { error } = await supabase.from("ad_campaigns").delete().eq("workspace_id", workspace.id).eq("id", c.id);
    if (error) return setError(friendlyError(error.message));
    reload();
  }

  return (
    <Card
      title="Campaigns"
      actions={canWrite && <Button onClick={() => setEditing("new")}>Add campaign</Button>}
    >
      <p className="mb-3 text-sm text-slate-500">
        Add each ad campaign you run, for example "Meta - Sofa sale". Then, under Lead sources, say which lead link, Sheet tab, form or import brings its leads,
        and enter what you spend on it under Ad spend.
      </p>
      {error && <Alert>{error}</Alert>}
      {!loaded ? (
        <Spinner />
      ) : campaigns.length === 0 ? (
        <Empty>No campaigns yet.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-2 pr-2">Campaign</th>
                <th className="py-2 pr-2">Platform</th>
                {branches.length > 1 && <th className="py-2 pr-2">Branch</th>}
                <th className="py-2 pr-2">Status</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {campaigns.map((c) => (
                <tr key={c.id}>
                  <td className="py-2 pr-2 font-medium">{c.name}</td>
                  <td className="py-2 pr-2">{PLATFORM_SHORT[c.platform] ?? c.platform}</td>
                  {branches.length > 1 && <td className="py-2 pr-2">{branches.find((b) => b.id === c.branch_id)?.name ?? "All"}</td>}
                  <td className="py-2 pr-2">
                    {c.is_active ? <Badge tone="bg-green-100 text-green-700">On</Badge> : <Badge>Off</Badge>}
                  </td>
                  <td className="py-2 text-right">
                    {canWrite && (
                      <div className="flex justify-end gap-2">
                        <Button variant="secondary" onClick={() => setEditing(c)}>Edit</Button>
                        <Button variant="danger" onClick={() => remove(c)}>Delete</Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <CampaignModal
          campaign={editing === "new" ? null : editing}
          branches={branches}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </Card>
  );
}

export function CampaignModal({ campaign, branches, onClose, onSaved, defaultName = "" }: {
  campaign: Campaign | null;
  branches: { id: string; name: string }[];
  onClose: () => void;
  onSaved: (c: Campaign) => void;
  defaultName?: string;
}) {
  const { workspace } = useWorkspace();
  const [v, setV] = useState({
    name: campaign?.name ?? defaultName,
    platform: campaign?.platform ?? "meta",
    branch_id: campaign?.branch_id ?? "",
    is_active: campaign?.is_active ?? true,
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!v.name.trim()) return setError("Enter a name.");
    setBusy(true);
    const row = { name: v.name.trim().slice(0, 120), platform: v.platform, branch_id: v.branch_id || null, is_active: v.is_active };
    const res = campaign
      ? await supabase.from("ad_campaigns").update(row).eq("workspace_id", workspace.id).eq("id", campaign.id).select().single()
      : await supabase.from("ad_campaigns").insert({ ...row, workspace_id: workspace.id }).select().single();
    setBusy(false);
    if (res.error) return setError(friendlyError(res.error.message));
    onSaved(res.data);
  }

  return (
    <Modal title={campaign ? "Edit campaign" : "Add campaign"} onClose={onClose}>
      <form className="space-y-3" onSubmit={save}>
        {error && <Alert>{error}</Alert>}
        <Field label="Campaign name" hint="Use the same name as in Ads Manager, so imports match by themselves.">
          <Input autoFocus maxLength={120} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        </Field>
        <Field label="Platform">
          <Select value={v.platform} onChange={(e) => setV({ ...v, platform: e.target.value })}>
            {PLATFORMS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </Field>
        {branches.length > 1 && (
          <Field label="Branch" hint="The branch filter on the report shows only that branch's campaigns.">
            <Select value={v.branch_id} onChange={(e) => setV({ ...v, branch_id: e.target.value })}>
              <option value="">All branches</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </Field>
        )}
        {campaign && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={v.is_active} onChange={(e) => setV({ ...v, is_active: e.target.checked })} />
            Campaign is on (off campaigns stay in the report but can't be picked for new leads)
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Lead sources -> campaign
// ---------------------------------------------------------------------------
type Source = { kind: string; origin_id: string; tab: string; name: string; leads: number; routed: boolean; campaign_id: string | null; untagged: number; created_at: string };

const KIND_LABEL: Record<string, string> = { link: "Lead link", form: "Lead form", import: "Excel import" };

export function useAdSources(workspaceId: string) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const reload = useCallback(async () => {
    const { data } = await supabase.rpc("ad_lead_sources", { p_workspace_id: workspaceId });
    setSources((data ?? []) as Source[]);
  }, [workspaceId]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { sources, reload };
}

function SourcesTab({ campaigns }: { campaigns: Campaign[] }) {
  const { workspace, canWrite } = useWorkspace();
  const { sources, reload } = useAdSources(workspace.id);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  // Sheet tabs sit under their link.
  const ordered = useMemo(() => {
    if (!sources) return [];
    const links = sources.filter((s) => s.kind === "link" && !s.tab);
    const tabs = sources.filter((s) => s.kind === "link" && s.tab);
    const rest = sources.filter((s) => s.kind !== "link");
    const out: Source[] = [];
    links.forEach((l) => {
      out.push(l);
      tabs.filter((t) => t.origin_id === l.origin_id).sort((a, b) => a.name.localeCompare(b.name)).forEach((t) => out.push(t));
    });
    tabs.filter((t) => !links.some((l) => l.origin_id === t.origin_id)).forEach((t) => out.push(t));
    return [...out, ...rest];
  }, [sources]);

  const untagged = (sources ?? []).filter((s) => !(s.kind === "link" && s.tab)).reduce((n, s) => n + Number(s.untagged), 0);

  async function choose(s: Source, value: string) {
    setError("");
    setNote("");
    const key = `${s.kind}:${s.origin_id}:${s.tab}`;
    setBusy(key);
    const { data, error } = await supabase.rpc("set_ad_lead_route", {
      p_workspace_id: workspace.id,
      p_kind: s.kind,
      p_origin_id: s.origin_id,
      p_tab: s.tab,
      p_campaign_id: value && value !== "none" ? value : null,
      p_clear: value === "",
    });
    setBusy("");
    if (error) return setError(error.message);
    if (data) setNote(`${data} existing lead${data === 1 ? "" : "s"} updated.`);
    reload();
  }

  const valueOf = (s: Source) => (!s.routed ? "" : s.campaign_id ?? "none");

  return (
    <Card title="Lead sources">
      <p className="mb-3 text-sm text-slate-500">
        Pick the campaign each lead source belongs to, or "Not from ads" for things like your website form. New leads from that source get the campaign
        automatically. Leads you changed by hand on the lead itself are left as they are.
      </p>
      {campaigns.length === 0 && <Alert tone="info">Add a campaign first, on the Campaigns tab.</Alert>}
      {untagged > 0 && (
        <Alert tone="warning">
          {untagged} lead{untagged === 1 ? "" : "s"} came from sources below that aren't set yet, so the report can't count {untagged === 1 ? "it" : "them"}.
        </Alert>
      )}
      {error && <Alert>{error}</Alert>}
      {note && <Alert tone="success">{note}</Alert>}
      {!sources ? (
        <Spinner />
      ) : ordered.length === 0 ? (
        <Empty>No lead links, lead forms or imports yet.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-2 pr-2">Lead source</th>
                <th className="py-2 pr-2 text-right">Leads</th>
                <th className="py-2 pr-2">Campaign</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ordered.map((s) => {
                const isTab = s.kind === "link" && !!s.tab;
                const key = `${s.kind}:${s.origin_id}:${s.tab}`;
                return (
                  <tr key={key} className={!isTab && Number(s.untagged) > 0 ? "bg-amber-50" : ""}>
                    <td className={`py-2 pr-2 ${isTab ? "pl-6" : ""}`}>
                      <div className="font-medium">{isTab ? `Sheet tab: ${s.name}` : s.name}</div>
                      <div className="text-xs text-slate-500">
                        {isTab ? "Leads from this tab only" : KIND_LABEL[s.kind]}
                        {!isTab && s.kind === "import" && ` · ${date(s.created_at)}`}
                        {!isTab && Number(s.untagged) > 0 && <span className="font-medium text-amber-700"> · {s.untagged} not counted yet</span>}
                      </div>
                    </td>
                    <td className="py-2 pr-2 text-right">{s.leads}</td>
                    <td className="py-2 pr-2">
                      <Select
                        className="w-auto! min-w-[220px]"
                        value={valueOf(s)}
                        disabled={!canWrite || busy === key || campaigns.length === 0}
                        onChange={(e) => choose(s, e.target.value)}
                        aria-label={`Campaign for ${s.name}`}
                      >
                        <option value="">{isTab ? "Same as the lead link" : "Not set"}</option>
                        <option value="none">Not from ads</option>
                        {campaigns.filter((c) => c.is_active || c.id === s.campaign_id).map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </Select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">Leads you add by hand count only when someone picks a campaign on the lead.</p>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Ad spend entries
// ---------------------------------------------------------------------------
type Spend = Tables<"ad_spend">;

function SpendTab({ campaigns }: { campaigns: Campaign[] }) {
  const { workspace, canWrite } = useWorkspace();
  const [month, setMonth] = useState(todayIst().slice(0, 7));
  const [campaign, setCampaign] = useState("");
  const [rows, setRows] = useState<Spend[] | null>(null);
  const [editing, setEditing] = useState<Spend | "new" | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [from, to] = monthBounds(`${month}-01`);
    let q = supabase.from("ad_spend").select("*").eq("workspace_id", workspace.id).gte("start_date", from).lte("start_date", to);
    if (campaign) q = q.eq("campaign_id", campaign);
    const { data, error } = await q.order("start_date").order("campaign_id");
    if (error) setError(error.message);
    setRows(data ?? []);
  }, [workspace.id, month, campaign]);
  useEffect(() => {
    load();
  }, [load]);

  async function remove(s: Spend) {
    if (!confirm("Delete this spend entry?")) return;
    const { error } = await supabase.from("ad_spend").delete().eq("workspace_id", workspace.id).eq("id", s.id);
    if (error) return setError(error.message);
    load();
  }

  const name = (id: string) => campaigns.find((c) => c.id === id)?.name ?? "Campaign";
  const total = (rows ?? []).reduce((n, r) => n + Number(r.amount), 0);
  const gst = (rows ?? []).reduce((n, r) => n + Number(r.gst), 0);

  return (
    <Card title="Ad spend" actions={canWrite && campaigns.length > 0 && <Button onClick={() => setEditing("new")}>Add spend</Button>}>
      <p className="mb-3 text-sm text-slate-500">
        Enter the amount spent as Ads Manager shows it (before GST), for a day or a whole month. Or import the Ads Manager file on the Import from Meta tab.
      </p>
      <div className="mb-3 flex flex-wrap gap-2">
        <Input type="month" className="w-auto!" value={month} max={todayIst().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Month" />
        <Select className="w-auto!" value={campaign} onChange={(e) => setCampaign(e.target.value)} aria-label="Campaign">
          <option value="">All campaigns</option>
          {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </div>
      {campaigns.length === 0 && <Alert tone="info">Add a campaign first, on the Campaigns tab.</Alert>}
      {error && <Alert>{error}</Alert>}
      {!rows ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Empty>No spend entered for {monthLabel(month)}.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-2 pr-2">Dates</th>
                <th className="py-2 pr-2">Campaign</th>
                <th className="py-2 pr-2">How</th>
                <th className="py-2 pr-2 text-right">Spent</th>
                <th className="py-2 pr-2 text-right">GST</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="py-1.5 pr-2">{r.start_date === r.end_date ? date(r.start_date) : `${date(r.start_date)} to ${date(r.end_date)}`}</td>
                  <td className="py-1.5 pr-2">{name(r.campaign_id)}</td>
                  <td className="py-1.5 pr-2 text-xs text-slate-500">{r.entry_source === "meta_file" ? "Meta file" : "Typed"}</td>
                  <td className="py-1.5 pr-2 text-right">{inr(r.amount)}</td>
                  <td className="py-1.5 pr-2 text-right">{Number(r.gst) ? inr(r.gst) : ""}</td>
                  <td className="py-1.5 text-right">
                    {canWrite && (
                      <div className="flex justify-end gap-2">
                        <Button variant="secondary" onClick={() => setEditing(r)}>Edit</Button>
                        <Button variant="danger" onClick={() => remove(r)}>Delete</Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-slate-300 font-medium">
              <tr>
                <td className="py-1.5 pr-2" colSpan={3}>Total for {monthLabel(month)}</td>
                <td className="py-1.5 pr-2 text-right">{inr(total)}</td>
                <td className="py-1.5 pr-2 text-right">{gst ? inr(gst) : ""}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {editing && (
        <SpendModal
          spend={editing === "new" ? null : editing}
          campaigns={campaigns}
          month={month}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </Card>
  );
}

function SpendModal({ spend, campaigns, month, onClose, onSaved }: {
  spend: Spend | null;
  campaigns: Campaign[];
  month: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { workspace } = useWorkspace();
  const today = todayIst();
  const [mFrom, mTo] = monthBounds(`${month}-01`);
  const initialMode = spend ? (spend.start_date === spend.end_date ? "day" : spend.start_date === mFrom && spend.end_date === mTo ? "month" : "range") : "month";
  const [mode, setMode] = useState<"day" | "month" | "range">(initialMode);
  const [v, setV] = useState({
    campaign_id: spend?.campaign_id ?? campaigns.find((c) => c.is_active)?.id ?? "",
    day: spend?.start_date ?? (today < mTo ? today : mTo),
    month: (spend?.start_date ?? `${month}-01`).slice(0, 7),
    start: spend?.start_date ?? mFrom,
    end: spend?.end_date ?? (today < mTo ? today : mTo),
    amount: spend ? String(spend.amount) : "",
    gst: spend && Number(spend.gst) ? String(spend.gst) : "",
    notes: spend?.notes ?? "",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    let start = v.start;
    let end = v.end;
    if (mode === "day") start = end = v.day;
    if (mode === "month") {
      [start, end] = monthBounds(`${v.month}-01`);
      if (end > today) end = today;
    }
    if (!v.campaign_id) return setError("Pick a campaign.");
    if (!start || !end || end < start) return setError("Check the dates.");
    if (start.slice(0, 7) !== end.slice(0, 7)) return setError("One entry can cover days in one month only. Add a separate entry for each month.");
    if (end > today) return setError("Spend can't be entered for a date in the future.");
    const amount = Number(v.amount);
    if (v.amount === "" || !isFinite(amount) || amount < 0) return setError("Enter the amount spent.");
    const gst = v.gst === "" ? 0 : Number(v.gst);
    if (!isFinite(gst) || gst < 0) return setError("GST must be a number.");
    const row = { campaign_id: v.campaign_id, start_date: start, end_date: end, amount, gst, notes: v.notes.trim() || null };
    setBusy(true);
    const res = spend
      ? await supabase.from("ad_spend").update(row).eq("workspace_id", workspace.id).eq("id", spend.id)
      : await supabase.from("ad_spend").insert({ ...row, workspace_id: workspace.id });
    setBusy(false);
    if (res.error) return setError(friendlyError(res.error.message));
    onSaved();
  }

  return (
    <Modal title={spend ? "Edit ad spend" : "Add ad spend"} onClose={onClose}>
      <form className="space-y-3" onSubmit={save}>
        {error && <Alert>{error}</Alert>}
        <Field label="Campaign">
          <Select value={v.campaign_id} onChange={(e) => setV({ ...v, campaign_id: e.target.value })}>
            <option value="">Pick a campaign</option>
            {campaigns.filter((c) => c.is_active || c.id === v.campaign_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="For">
          <div className="flex flex-wrap gap-3 text-sm">
            {([["month", "A whole month"], ["day", "One day"], ["range", "Some days in a month"]] as const).map(([k, l]) => (
              <label key={k} className="flex items-center gap-1.5">
                <input type="radio" checked={mode === k} onChange={() => setMode(k)} /> {l}
              </label>
            ))}
          </div>
        </Field>
        {mode === "month" && (
          <Field label="Month" hint="For the current month, spend counts up to today.">
            <Input type="month" max={today.slice(0, 7)} value={v.month} onChange={(e) => setV({ ...v, month: e.target.value })} />
          </Field>
        )}
        {mode === "day" && (
          <Field label="Day">
            <Input type="date" max={today} value={v.day} onChange={(e) => setV({ ...v, day: e.target.value })} />
          </Field>
        )}
        {mode === "range" && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="From">
              <Input type="date" max={today} value={v.start} onChange={(e) => setV({ ...v, start: e.target.value })} />
            </Field>
            <Field label="To">
              <Input type="date" max={today} value={v.end} onChange={(e) => setV({ ...v, end: e.target.value })} />
            </Field>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount spent (₹)" hint="Before GST, as Ads Manager shows it.">
            <Input type="number" min="0" step="0.01" inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
          </Field>
          <Field label="GST paid (₹)" hint="Optional.">
            <div className="flex gap-1">
              <Input type="number" min="0" step="0.01" inputMode="decimal" value={v.gst} onChange={(e) => setV({ ...v, gst: e.target.value })} />
              <Button
                type="button"
                variant="secondary"
                className="shrink-0 !px-2"
                title="18% of the amount spent"
                onClick={() => setV({ ...v, gst: v.amount ? String(Math.round(Number(v.amount) * 18) / 100) : "" })}
              >
                18%
              </Button>
            </div>
          </Field>
        </div>
        <Field label="Note">
          <Textarea rows={2} maxLength={500} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Import from a Meta Ads Manager file
// ---------------------------------------------------------------------------
type CheckResult = { ok: boolean; problems: { row: number; reason: string }[]; added: number; updated: number; unchanged: number; total: number; import_id?: string };

function ImportTab({ campaigns, reloadCampaigns }: { campaigns: Campaign[]; reloadCampaigns: () => Promise<void> }) {
  const { workspace, canWrite } = useWorkspace();
  const { branches } = useBranches(workspace.id);
  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState<SpendFile | null>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const [aliases, setAliases] = useState<Record<string, string>>({});
  const [withGst, setWithGst] = useState(false);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [done, setDone] = useState<CheckResult | null>(null);
  const [creating, setCreating] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [imports, setImports] = useState<Tables<"ad_spend_imports">[]>([]);

  const loadImports = useCallback(async () => {
    const { data } = await supabase.from("ad_spend_imports").select("*").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(20);
    setImports(data ?? []);
  }, [workspace.id]);
  useEffect(() => {
    loadImports();
    supabase.from("ad_campaign_aliases").select("alias, campaign_id").eq("workspace_id", workspace.id).then(({ data }) => {
      setAliases(Object.fromEntries((data ?? []).map((a) => [a.alias, a.campaign_id])));
    });
  }, [loadImports, workspace.id]);

  const names = useMemo(() => [...new Set((parsed?.rows ?? []).map((r) => r.campaign))].sort(), [parsed]);

  // Match file names to campaigns: remembered names first, then same name.
  useEffect(() => {
    setMap((m) => {
      const next = { ...m };
      names.forEach((n) => {
        if (next[n]) return;
        const key = n.trim().toLowerCase();
        const hit = aliases[key] ?? campaigns.find((c) => c.name.trim().toLowerCase() === key)?.id;
        if (hit) next[n] = hit;
      });
      return next;
    });
  }, [names, aliases, campaigns]);

  async function pickFile(file: File | undefined) {
    setError("");
    setCheck(null);
    setDone(null);
    setParsed(null);
    setMap({});
    if (!file) return;
    setFileName(file.name);
    try {
      const p = await readSpendFile(file);
      if (!p.rows.length) throw new Error("No spend rows found in this file.");
      setParsed(p);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const payload = () =>
    (parsed?.rows ?? []).map((r) => ({ row: r.row, campaign_id: map[r.campaign] || null, alias: r.campaign, start: r.start, end: r.end, amount: r.amount }));

  async function run(dry: boolean) {
    setError("");
    setBusy(true);
    const { data, error } = await supabase.rpc("import_ad_spend", {
      p_workspace_id: workspace.id,
      p_file_name: fileName,
      p_rows: payload(),
      p_gst_rate: withGst ? 18 : 0,
      p_dry_run: dry,
    });
    setBusy(false);
    if (error) return setError(error.message);
    const r = data as unknown as CheckResult;
    if (dry || !r.ok) setCheck(r);
    else {
      setDone(r);
      setCheck(null);
      setParsed(null);
      loadImports();
    }
  }

  async function undo(i: Tables<"ad_spend_imports">) {
    if (!confirm(`Undo the import of "${i.file_name}"? The spend it added is removed and amounts it changed go back.`)) return;
    const { error } = await supabase.rpc("undo_ad_spend_import", { p_import_id: i.id });
    if (error) return setError(error.message);
    loadImports();
  }

  const unmatched = names.filter((n) => !map[n]);
  const fileTotal = (parsed?.rows ?? []).reduce((n, r) => n + r.amount, 0);
  const dates = (parsed?.rows ?? []).map((r) => r.start).sort();

  return (
    <div className="space-y-4">
      <Card title="Import from Meta Ads Manager">
        <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>In Ads Manager, open the Campaigns tab and pick the dates.</li>
          <li>Choose Breakdown › By time › Day (or Month), so each row is one campaign on one day.</li>
          <li>Click Export › Export table data, and download it as .xlsx or .csv.</li>
          <li>Pick the file here. Importing the same days again updates them; it never adds them twice.</li>
        </ol>
        {error && <Alert>{error}</Alert>}
        {done && (
          <Alert tone="success">
            Saved: {done.added} new, {done.updated} updated, {done.unchanged} already the same. Total in the file {inr(done.total)}.
          </Alert>
        )}
        <input
          type="file"
          accept=".xlsx,.csv,.tsv,.txt"
          disabled={!canWrite}
          onChange={(e) => pickFile(e.target.files?.[0])}
          className="block text-sm file:mr-3 file:rounded-md file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-brand-700"
        />
        {parsed && (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-slate-600">
              {parsed.rows.length} row{parsed.rows.length === 1 ? "" : "s"}, {dates[0] && `${date(dates[0])} to ${date(dates[dates.length - 1])}`}, total {inr(fileTotal)}.
              Columns used: {parsed.columns.campaign}, {parsed.columns.date}, {parsed.columns.amount}.
              {parsed.skipped.length > 0 && ` ${parsed.skipped.length} row${parsed.skipped.length === 1 ? "" : "s"} left out (totals or empty rows).`}
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="py-2 pr-2">Campaign in the file</th>
                    <th className="py-2 pr-2 text-right">Spent</th>
                    <th className="py-2 pr-2">Your campaign</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {names.map((n) => (
                    <tr key={n} className={map[n] ? "" : "bg-amber-50"}>
                      <td className="py-1.5 pr-2">{n}</td>
                      <td className="py-1.5 pr-2 text-right">{inr(parsed.rows.filter((r) => r.campaign === n).reduce((s, r) => s + r.amount, 0))}</td>
                      <td className="py-1.5 pr-2">
                        <Select
                          className="w-auto! min-w-[200px]"
                          value={map[n] ?? ""}
                          onChange={(e) => {
                            if (e.target.value === "__new") return setCreating(n);
                            setMap({ ...map, [n]: e.target.value });
                            setCheck(null);
                          }}
                          aria-label={`Campaign for ${n}`}
                        >
                          <option value="">Pick a campaign</option>
                          {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          <option value="__new">+ New campaign with this name</option>
                        </Select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={withGst} onChange={(e) => { setWithGst(e.target.checked); setCheck(null); }} />
              Also record 18% GST on top of these amounts (Meta adds GST to its invoices in India)
            </label>
            {check && (
              check.ok ? (
                <Alert tone="info">
                  Ready: {check.added} new entr{check.added === 1 ? "y" : "ies"}, {check.updated} updated, {check.unchanged} already the same. Nothing is saved until you click Save.
                </Alert>
              ) : (
                <Alert>
                  Nothing was saved. Fix these first:
                  <ul className="mt-1 list-disc pl-5">
                    {check.problems.slice(0, 10).map((p, i) => <li key={i}>Row {p.row}: {p.reason}</li>)}
                  </ul>
                  {check.problems.length > 10 && <p>…and {check.problems.length - 10} more.</p>}
                </Alert>
              )
            )}
            <div className="flex gap-2">
              <Button variant="secondary" disabled={busy || unmatched.length > 0} onClick={() => run(true)}>
                {unmatched.length > 0 ? `Pick a campaign for ${unmatched.length} name${unmatched.length === 1 ? "" : "s"}` : busy ? "Checking…" : "Check file"}
              </Button>
              {check?.ok && <Button disabled={busy} onClick={() => run(false)}>{busy ? "Saving…" : "Save"}</Button>}
            </div>
          </div>
        )}
      </Card>
      <Card title="Past imports">
        {imports.length === 0 ? (
          <Empty>No imports yet.</Empty>
        ) : (
          <table className="w-full text-sm">
            <tbody className="divide-y divide-slate-100">
              {imports.map((i) => (
                <tr key={i.id}>
                  <td className="py-1.5 pr-2">
                    <div className="font-medium">{i.file_name}</div>
                    <div className="text-xs text-slate-500">
                      {date(i.created_at)} · {i.added} new, {i.updated} updated · {inr(i.total_amount)}
                    </div>
                  </td>
                  <td className="py-1.5 text-right">
                    {i.undone_at ? <Badge>Undone</Badge> : canWrite && <Button variant="secondary" onClick={() => undo(i)}>Undo</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {creating !== null && (
        <CampaignModal
          campaign={null}
          branches={branches}
          defaultName={creating}
          onClose={() => setCreating(null)}
          onSaved={async (c) => {
            setMap((m) => ({ ...m, [creating]: c.id }));
            setCreating(null);
            setCheck(null);
            await reloadCampaigns();
          }}
        />
      )}
    </div>
  );
}
