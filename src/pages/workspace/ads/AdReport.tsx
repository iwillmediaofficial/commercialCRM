// Ad spend vs leads: the company's own ads, month by month or for a financial year.
// Every number comes from the ad_report() database function, so the screen,
// the Excel file and the PDF always agree.
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router";
import { supabase } from "../../../lib/supabase";
import { useWorkspace } from "../../../lib/workspace";
import { useBranches } from "../../../lib/branches";
import { inr } from "../../../lib/format";
import { Alert, Button, Card, Input, Select, Spinner } from "../../../components/ui";
import { PLATFORMS, addMonthsIso, fyStartOf, monthLabel, todayIst, useAdCampaigns } from "./adShared";
import { BarChart, COLORS } from "./charts";

type Totals = { spend: number; gst: number; leads: number; won: number; lost: number; junk: number; open: number; removed: number; value: number };
type MonthRow = Totals & { m: string };
type CampaignRow = Totals & { id: string; name: string; platform: string; is_active: boolean; branch_id: string | null };
type Scenario = { name: string; rate: number; cpl: number; leads: number; budget: number; daily: number };
type Report = {
  from: string;
  to: string;
  months: MonthRow[];
  campaigns: CampaignRow[];
  previous: { spend: number; gst: number; leads: number; won: number; value: number; from: string };
  crm: { tagged: number; not_ads: number; untagged: number; total: number };
  repeats: number;
  gaps: { campaign_id: string; name: string; month: string; kind: "spend_no_leads" | "leads_no_spend"; spend: number; leads: number }[];
  forecast: {
    month: string; days: number; basis_months: number; basis_from: string; basis_to: string;
    spend: number; leads: number; won: number; open: number; rate: number | null; cpl: number | null;
    target: number | null; enough: boolean; open_share: number | null; scenarios: Scenario[];
  };
};

const n = (v: unknown) => Number(v ?? 0);
const pct = (v: number | null | undefined, digits = 1) => (v == null || !isFinite(v) ? "–" : `${(v * 100).toFixed(digits)}%`);
const money = (v: number | null | undefined) => (v == null || !isFinite(v) ? "–" : inr(Math.round(v * 100) / 100));
// Short money for chart axes: keep one decimal when needed so ticks like ₹1.5k and ₹2k stay distinct.
const trim = (x: number) => String(Number(x.toFixed(1)));
const short = (v: number) => (v >= 100000 ? `₹${trim(v / 100000)}L` : v >= 1000 ? `₹${trim(v / 1000)}k` : `₹${Math.round(v)}`);
// One section of the report shows at a time on screen; the PDF prints them all.
const SECTIONS = [
  ["spend", "Spend vs leads"],
  ["outcomes", "Lead outcomes"],
  ["rate", "Win rate"],
  ["forecast", "Budget forecast"],
  ["months", "Month by month"],
  ["campaigns", "Campaigns"],
] as const;
type SectionKey = (typeof SECTIONS)[number][0];

const sum = (rows: Totals[], k: keyof Totals) => rows.reduce((s, r) => s + n(r[k]), 0);

export default function AdReport() {
  const { workspace, isAdmin, canWrite, hasModule } = useWorkspace();
  const { branches } = useBranches(workspace.id);
  const { campaigns } = useAdCampaigns(workspace.id);
  const today = todayIst();
  const [params, setParams] = useSearchParams();
  const section: SectionKey = SECTIONS.some(([k]) => k === params.get("section")) ? (params.get("section") as SectionKey) : "spend";
  const show = (k: SectionKey) => (section === k ? "" : "hidden print:block");
  const [view, setView] = useState<"monthly" | "yearly">("monthly");
  const [fromM, setFromM] = useState(addMonthsIso(today, -5).slice(0, 7));
  const [toM, setToM] = useState(today.slice(0, 7));
  const [fy, setFy] = useState(fyStartOf(today));
  const [campaign, setCampaign] = useState("");
  const [platform, setPlatform] = useState("");
  const [branch, setBranch] = useState("");
  const [withGst, setWithGst] = useState(false);
  const [basis, setBasis] = useState(3);
  const [target, setTarget] = useState("");
  const [savedTarget, setSavedTarget] = useState<number | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [allowed, setAllowed] = useState<boolean | null>(isAdmin ? true : null);
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 }>({ k: "spend", dir: -1 });

  useEffect(() => {
    if (isAdmin) return setAllowed(true);
    supabase.rpc("can_view_ad_reports", { ws: workspace.id }).then(({ data }) => setAllowed(data === true));
  }, [isAdmin, workspace.id]);

  const range = useMemo(() => {
    if (view === "yearly") {
      const end = addMonthsIso(fy, 11);
      return { from: fy, to: end.slice(0, 7) > today.slice(0, 7) ? `${today.slice(0, 7)}-01` : end };
    }
    const [a, b] = fromM <= toM ? [fromM, toM] : [toM, fromM];
    return { from: `${a}-01`, to: `${b}-01` };
  }, [view, fy, fromM, toM, today]);

  const targetNum = target.trim() === "" ? null : Math.max(1, Math.floor(Number(target)) || 0) || null;

  useEffect(() => {
    if (!allowed) return;
    let off = false;
    setLoading(true);
    setError("");
    const t = window.setTimeout(async () => {
      const { data, error } = await supabase.rpc("ad_report", {
        p_workspace_id: workspace.id,
        p_from: range.from,
        p_to: range.to,
        p_campaign: campaign || null,
        p_platform: platform || null,
        p_branch: branch || null,
        p_basis_months: basis,
        p_target: targetNum,
      });
      if (off) return;
      setLoading(false);
      if (error) return setError(error.message);
      const r = data as unknown as Report;
      setReport(r);
      if (targetNum === null && r.forecast.target != null) {
        setSavedTarget(r.forecast.target);
        setTarget(String(r.forecast.target));
      }
    }, 250);
    return () => {
      off = true;
      window.clearTimeout(t);
    };
  }, [allowed, workspace.id, range, campaign, platform, branch, basis, targetNum]);

  // A saved target belongs to a campaign choice; reload it when that changes.
  useEffect(() => {
    setTarget("");
    setSavedTarget(null);
  }, [campaign]);

  async function saveTarget() {
    if (!report || targetNum === null) return;
    const month = `${report.forecast.month}-01`;
    const existing = await supabase
      .from("ad_forecast_targets")
      .select("id")
      .eq("workspace_id", workspace.id)
      .eq("month", month)
      .filter("campaign_id", campaign ? "eq" : "is", campaign || null)
      .maybeSingle();
    const res = existing.data
      ? await supabase.from("ad_forecast_targets").update({ target_wins: targetNum }).eq("id", existing.data.id)
      : await supabase.from("ad_forecast_targets").insert({ workspace_id: workspace.id, month, campaign_id: campaign || null, target_wins: targetNum });
    if (res.error) return setError(res.error.message);
    setSavedTarget(targetNum);
  }

  if (!hasModule("leads")) return <Card title="Ad spend vs leads"><p className="text-sm text-slate-500">Your plan doesn't include leads.</p></Card>;
  if (allowed === null) return <Spinner />;
  if (!allowed) return <Card title="Ad spend vs leads"><p className="text-sm text-slate-500">Ask your company owner to turn on "Can see ad report" for you on the Team page.</p></Card>;

  const months = report?.months ?? [];
  const spendOf = (t: { spend: number; gst: number }) => n(t.spend) + (withGst ? n(t.gst) : 0);
  const tot = {
    spend: months.reduce((s, m) => s + spendOf(m), 0),
    leads: sum(months, "leads"),
    won: sum(months, "won"),
    lost: sum(months, "lost"),
    junk: sum(months, "junk"),
    open: sum(months, "open"),
    removed: sum(months, "removed"),
    value: sum(months, "value"),
  };
  const prev = report?.previous;
  const prevSpend = prev ? spendOf(prev) : 0;
  const cpl = tot.leads ? tot.spend / tot.leads : null;
  const rate = tot.leads ? tot.won / tot.leads : null;
  const cpw = tot.won ? tot.spend / tot.won : null;
  const prevCpl = prev && n(prev.leads) ? prevSpend / n(prev.leads) : null;
  const prevRate = prev && n(prev.leads) ? n(prev.won) / n(prev.leads) : null;
  const roas = tot.spend > 0 && tot.value > 0 ? tot.value / tot.spend : null;
  const periodName = view === "yearly" ? `FY ${fy.slice(0, 4)}-${String(Number(fy.slice(2, 4)) + 1).padStart(2, "0")}` : `${monthLabel(range.from.slice(0, 7), true)} to ${monthLabel(range.to.slice(0, 7), true)}`;
  const campaignName = campaign ? campaigns.find((c) => c.id === campaign)?.name ?? "Campaign" : "All ads";

  const change = (now: number | null, before: number | null, goodUp: boolean, asPoints = false) => {
    if (now == null || before == null || !prev || (n(prev.leads) === 0 && n(prev.spend) === 0)) return null;
    if (asPoints) {
      const d = (now - before) * 100;
      if (Math.abs(d) < 0.05) return { text: "same as before", tone: "text-slate-500" };
      return { text: `${d > 0 ? "▲" : "▼"} ${Math.abs(d).toFixed(1)} pts vs previous`, tone: d > 0 === goodUp ? "text-green-700" : "text-red-600" };
    }
    if (before === 0) return null;
    const d = (now - before) / before;
    if (Math.abs(d) < 0.005) return { text: "same as before", tone: "text-slate-500" };
    return { text: `${d > 0 ? "▲" : "▼"} ${Math.abs(d * 100).toFixed(0)}% vs previous`, tone: d > 0 === goodUp ? "text-green-700" : "text-red-600" };
  };

  const tiles: { label: string; value: string; sub?: { text: string; tone: string } | null; hint?: string }[] = [
    { label: withGst ? "Total ad spend (with GST)" : "Total ad spend", value: money(tot.spend), sub: change(tot.spend, prevSpend, false) },
    { label: "Total leads", value: tot.leads.toLocaleString("en-IN"), sub: change(tot.leads, prev ? n(prev.leads) : null, true) },
    { label: "Cost per lead", value: money(cpl), sub: change(cpl, prevCpl, false) },
    { label: "Lead-to-won rate", value: pct(rate, 2), sub: change(rate, prevRate, true, true) },
  ];
  const tiles2 = [
    { label: "Won", value: tot.won.toLocaleString("en-IN") },
    { label: "Cost per win", value: money(cpw) },
    { label: "Junk leads", value: tot.leads ? `${tot.junk} (${pct(tot.junk / tot.leads, 0)})` : "0" },
    { label: "Return on ad spend", value: roas == null ? "–" : `${roas.toFixed(2)}×`, hint: roas == null ? "Fill in deal value on won leads to see this." : `Won lead value ${inr(tot.value)}` },
  ];

  const labelOf = (m: string) => monthLabel(m, true).replace(" 20", " '");
  const spendBars = months.map((m) => ({
    label: labelOf(m.m),
    segments: [{ key: "s", label: "Spend", value: spendOf(m), color: COLORS.spend }],
    top: spendOf(m) ? short(spendOf(m)) : "",
    tip: [`Spend: ${inr(spendOf(m))}`, `Leads: ${n(m.leads)}`, `Cost per lead: ${n(m.leads) ? money(spendOf(m) / n(m.leads)) : "–"}`],
  }));
  const leadBars = months.map((m) => ({
    label: labelOf(m.m),
    segments: [{ key: "l", label: "Leads", value: n(m.leads), color: COLORS.leads }],
    tip: [`Leads: ${n(m.leads)}`, `Cost per lead: ${n(m.leads) ? money(spendOf(m) / n(m.leads)) : "–"}`],
  }));
  const outcomeBars = months.map((m) => ({
    label: labelOf(m.m),
    segments: [
      { key: "won", label: "Won", value: n(m.won), color: COLORS.won },
      { key: "lost", label: "Lost", value: n(m.lost), color: COLORS.lost },
      { key: "open", label: "Still open", value: n(m.open), color: COLORS.open },
      { key: "removed", label: "Deleted", value: n(m.removed), color: COLORS.removed },
    ],
    top: n(m.leads) ? `${n(m.leads)}` : "",
  }));
  const rateBars = months.map((m) => ({
    label: labelOf(m.m),
    segments: [{ key: "r", label: "Won ÷ leads", value: n(m.leads) ? (n(m.won) / n(m.leads)) * 100 : 0, color: COLORS.rate }],
    top: n(m.leads) ? `${((n(m.won) / n(m.leads)) * 100).toFixed(1)}%` : "",
    tip: [`${n(m.won)} won of ${n(m.leads)} leads`],
  }));
  const hasRemoved = tot.removed > 0;

  const fc = report?.forecast;
  const scen = fc?.scenarios ?? [];
  const fcBars = scen.map((s) => ({
    label: s.name,
    segments: [{ key: "b", label: "Budget", value: n(s.budget) * (withGst ? 1.18 : 1), color: s.name === "Baseline" ? COLORS.spend : s.name === "Favourable" ? "#93c5fd" : COLORS.lost }],
    top: inr(Math.ceil(n(s.budget) * (withGst ? 1.18 : 1))),
    tip: [`${n(s.leads)} leads needed`, `Cost per lead ${money(n(s.cpl))}`, `Win rate ${pct(n(s.rate), 2)}`, `${inr(Math.ceil(n(s.daily) * (withGst ? 1.18 : 1)))} a day`],
  }));

  const campRows = [...(report?.campaigns ?? [])].sort((a, b) => {
    const val = (r: CampaignRow) =>
      sort.k === "name" ? r.name.toLowerCase()
      : sort.k === "cpl" ? (n(r.leads) ? spendOf(r) / n(r.leads) : Infinity)
      : sort.k === "rate" ? (n(r.leads) ? n(r.won) / n(r.leads) : -1)
      : sort.k === "cpw" ? (n(r.won) ? spendOf(r) / n(r.won) : Infinity)
      : sort.k === "spend" ? spendOf(r) : n(r[sort.k as keyof Totals]);
    const va = val(a), vb = val(b);
    return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir;
  });

  // Data checks: everything that could make the numbers wrong.
  const checks: { tone: "warning" | "info"; text: string; link?: string }[] = [];
  if (report) {
    if (n(report.crm.untagged) > 0)
      checks.push({ tone: "warning", text: `${report.crm.untagged} lead${n(report.crm.untagged) === 1 ? "" : "s"} in these months came from a lead link, form or import that isn't set to a campaign (or "Not from ads") yet, so ${n(report.crm.untagged) === 1 ? "it isn't" : "they aren't"} counted.`, link: "ad-campaigns?tab=sources" });
    report.gaps.filter((g) => g.kind === "spend_no_leads").forEach((g) =>
      checks.push({ tone: "warning", text: `${g.name}: ${inr(n(g.spend))} spent in ${monthLabel(g.month)} but no leads tied to it. Check its lead sources.`, link: "ad-campaigns?tab=sources" }));
    report.gaps.filter((g) => g.kind === "leads_no_spend" && g.month < today.slice(0, 7)).forEach((g) =>
      checks.push({ tone: "warning", text: `${g.name}: ${g.leads} lead${g.leads === 1 ? "" : "s"} in ${monthLabel(g.month)} but no spend entered. Add it under Ad spend.`, link: "ad-campaigns?tab=spend" }));
    if (tot.leads > 0 && tot.open / tot.leads > 0.4)
      checks.push({ tone: "info", text: `${pct(tot.open / tot.leads, 0)} of these leads are still open, so the win rate will rise as they close.` });
    if (n(report.repeats) > 0)
      checks.push({ tone: "info", text: `${report.repeats} repeat enquir${n(report.repeats) === 1 ? "y was" : "ies were"} skipped as already in the CRM. They aren't counted as new leads.` });
  }

  async function exportExcel() {
    if (!report) return;
    const { default: writeXlsxFile } = await import("write-excel-file/browser");
    const head = (cols: string[]) => cols.map((h) => ({ value: h, fontWeight: "bold" as const }));
    const r2 = (v: number | null) => (v == null || !isFinite(v) ? null : Math.round(v * 100) / 100);
    const monthSheet = [
      head(["Month", withGst ? "Spend with GST (₹)" : "Spend (₹)", "Leads", "Won", "Lost", "Junk", "Still open", "Deleted", "Cost per lead (₹)", "Win rate %", "Cost per win (₹)", "Won value (₹)"]),
      ...months.map((m) => [monthLabel(m.m), r2(spendOf(m)), n(m.leads), n(m.won), n(m.lost), n(m.junk), n(m.open), n(m.removed),
        r2(n(m.leads) ? spendOf(m) / n(m.leads) : null), r2(n(m.leads) ? (n(m.won) / n(m.leads)) * 100 : null), r2(n(m.won) ? spendOf(m) / n(m.won) : null), r2(n(m.value))]),
      ["Total", r2(tot.spend), tot.leads, tot.won, tot.lost, tot.junk, tot.open, tot.removed, r2(cpl), r2(rate == null ? null : rate * 100), r2(cpw), r2(tot.value)],
    ];
    const campSheet = [
      head(["Campaign", "Platform", withGst ? "Spend with GST (₹)" : "Spend (₹)", "Leads", "Won", "Lost", "Still open", "Cost per lead (₹)", "Win rate %", "Cost per win (₹)"]),
      ...campRows.map((c) => [c.name, c.platform, r2(spendOf(c)), n(c.leads), n(c.won), n(c.lost), n(c.open), r2(n(c.leads) ? spendOf(c) / n(c.leads) : null), r2(n(c.leads) ? (n(c.won) / n(c.leads)) * 100 : null), r2(n(c.won) ? spendOf(c) / n(c.won) : null)]),
    ];
    const summary = [
      head(["", ""]),
      ["Company", workspace.name], ["Report", `Ad spend vs leads · ${campaignName}`], ["Period", periodName],
      ["Spend", withGst ? "With GST" : "Before GST"],
      ["Total ad spend (₹)", r2(tot.spend)], ["Total leads", tot.leads], ["Cost per lead (₹)", r2(cpl)], ["Lead-to-won rate %", r2(rate == null ? null : rate * 100)],
      ["Won", tot.won], ["Cost per win (₹)", r2(cpw)],
      ["Leads not from ads in these months", n(report.crm.not_ads)], ["Leads not counted (source not set)", n(report.crm.untagged)],
      ...(fc && scen.length ? [["", ""], [`Forecast for ${monthLabel(fc.month)}`, `${fc.target} wins`], ...scen.map((s) => [`${s.name} budget (₹)`, Math.ceil(n(s.budget) * (withGst ? 1.18 : 1))])] : []),
    ];
    await writeXlsxFile(
      [
        { sheet: "Summary", data: summary, columns: [{ width: 38 }, { width: 30 }] },
        { sheet: "Months", data: monthSheet, columns: monthSheet[0].map(() => ({ width: 16 })), stickyRowsCount: 1 },
        { sheet: "Campaigns", data: campSheet, columns: campSheet[0].map((_, i) => ({ width: i === 0 ? 32 : 16 })), stickyRowsCount: 1 },
      ],
      { worker: false },
    ).toFile(`ad-spend-vs-leads-${range.from.slice(0, 7)}-to-${range.to.slice(0, 7)}.xlsx`);
  }

  const th = (k: string, label: string, right = true) => (
    <th className={`py-2 pr-2 ${right ? "text-right" : ""}`}>
      <button className="hover:text-slate-800 print:pointer-events-none" onClick={() => setSort({ k, dir: sort.k === k ? (sort.dir === 1 ? -1 : 1) : k === "name" ? 1 : -1 })}>
        {label}{sort.k === k ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
      </button>
    </th>
  );

  const body = report && (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{t.label}</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900">{t.value}</div>
            {t.sub && <div className={`text-xs ${t.sub.tone}`}>{t.sub.text}</div>}
          </div>
        ))}
        {tiles2.map((t) => (
          <div key={t.label} className="rounded-lg p-3 ring-1 ring-slate-200" title={t.hint}>
            <div className="text-xs text-slate-500">{t.label}</div>
            <div className="text-base font-semibold text-slate-800">{t.value}</div>
          </div>
        ))}
      </div>

      {checks.length > 0 && (
        <div className="rounded-lg bg-amber-50 p-3 ring-1 ring-amber-200 print:bg-white">
          <div className="mb-1 text-sm font-semibold text-amber-900">Data checks</div>
          <ul className="space-y-1 text-sm text-amber-900">
            {checks.map((c, i) => (
              <li key={i} className={c.tone === "info" ? "text-slate-700" : ""}>
                {c.tone === "warning" ? "⚠ " : "ℹ "}{c.text}{" "}
                {c.link && isAdmin && <Link className="font-medium text-brand-700 underline print:hidden" to={`/w/${workspace.slug}/${c.link}`}>Fix</Link>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap gap-1 border-b border-slate-200 print:hidden" role="tablist" aria-label="Report sections">
        {SECTIONS.map(([k, l]) => (
          <button
            key={k}
            role="tab"
            aria-selected={section === k}
            onClick={() => setParams((p) => { p.set("section", k); return p; }, { replace: true })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${section === k ? "border-brand-700 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}
          >
            {l}
          </button>
        ))}
      </div>

      {tot.leads === 0 && tot.spend === 0 && ["spend", "outcomes", "rate"].includes(section) ? (
        <Alert tone="info">
          No ad spend or ad leads in these months yet.{" "}
          {isAdmin && <>Add your campaigns and set your lead sources on <Link className="underline" to={`/w/${workspace.slug}/ad-campaigns`}>Ad campaigns</Link>.</>}
        </Alert>
      ) : (
        <div className="space-y-5">
          <section className={`break-inside-avoid ${show("spend")}`}>
            <h3 className="text-sm font-semibold text-slate-800">Ad spend vs leads</h3>
            <p className="mb-1 text-xs text-slate-500">Spend{withGst ? " with GST" : ""} per month, and the leads it brought</p>
            <BarChart bars={spendBars} height={220} format={short} ariaLabel="Ad spend by month" />
            <BarChart bars={leadBars} height={200} ariaLabel="Leads by month" />
          </section>
          <section className={`break-inside-avoid ${show("outcomes")}`}>
            <h3 className="text-sm font-semibold text-slate-800">Lead outcomes by month the lead came in</h3>
            <p className="mb-1 text-xs text-slate-500">Won, lost and still open, for the leads that arrived that month</p>
            <BarChart
              bars={outcomeBars}
              height={360}
              ariaLabel="Lead outcomes by month"
              legend={[
                { label: "Won", color: COLORS.won },
                { label: "Lost", color: COLORS.lost },
                { label: "Still open", color: COLORS.open },
                ...(hasRemoved ? [{ label: "Deleted", color: COLORS.removed }] : []),
              ]}
            />
          </section>
          <section className={`break-inside-avoid ${show("rate")}`}>
            <h3 className="text-sm font-semibold text-slate-800">Lead-to-won rate</h3>
            <p className="mb-1 text-xs text-slate-500">Won ÷ leads for each month</p>
            <BarChart
              bars={rateBars}
              height={320}
              format={(v) => `${Math.round(v)}%`}
              refLine={rate != null ? { value: rate * 100, label: `Overall ${pct(rate, 2)}` } : undefined}
              ariaLabel="Lead-to-won rate by month"
            />
          </section>
          <section className={`break-inside-avoid ${show("forecast")}`}>
            <h3 className="text-sm font-semibold text-slate-800">{fc ? `${monthLabel(fc.month)} ad budget forecast` : "Budget forecast"}</h3>
            {fc && (
              <>
                <div className="mb-2 mt-1 flex flex-wrap items-center gap-2 text-sm print:hidden">
                  <span className="text-slate-600">Target wins</span>
                  <Input type="number" min="1" step="1" className="!w-24" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Target wins" />
                  {isAdmin && canWrite && targetNum !== null && targetNum !== savedTarget && (
                    <Button variant="secondary" onClick={saveTarget}>Save target</Button>
                  )}
                  <span className="text-slate-600">based on the last</span>
                  <Select className="!w-auto" value={basis} onChange={(e) => setBasis(Number(e.target.value))} aria-label="Months used">
                    <option value={3}>3 full months</option>
                    <option value={6}>6 full months</option>
                  </Select>
                </div>
                <p className="mb-1 text-xs text-slate-500">
                  {monthLabel(fc.basis_from, true)} to {monthLabel(fc.basis_to, true)}: {n(fc.leads)} leads, {n(fc.won)} won, {inr(n(fc.spend))} spent
                  {fc.rate != null && ` · rate ${pct(fc.rate, 2)}, ${money(fc.cpl)} per lead`}
                </p>
                {fc.target == null ? (
                  <Alert tone="info">Type how many wins you want next month to see the budget.</Alert>
                ) : !fc.enough ? (
                  <Alert tone="info">Not enough data yet. The forecast needs at least 50 leads, 5 wins and some spend in those months.</Alert>
                ) : (
                  <>
                    <BarChart bars={fcBars} height={280} format={short} ariaLabel="Budget forecast" />
                    {(() => {
                      const b = scen.find((s) => s.name === "Baseline");
                      return b ? (
                        <p className="mt-1 text-sm font-semibold text-slate-800">
                          Baseline: {inr(Math.ceil(n(b.budget) * (withGst ? 1.18 : 1)))} for the month · {inr(Math.ceil(n(b.daily) * (withGst ? 1.18 : 1)))} a day · {n(b.leads)} new leads · {fc.target} target wins
                        </p>
                      ) : null;
                    })()}
                    <p className="mt-1 text-xs text-slate-500">
                      Budget = leads needed (rounded up) × cost per lead. Favourable and Cautious move cost per lead and win rate by 20% either way; they are not guarantees.
                      Wins may come after the month ends.{n(fc.open_share) > 0.4 && " Many of those leads are still open, so this forecast is probably on the high side."}
                    </p>
                  </>
                )}
              </>
            )}
          </section>
        </div>
      )}

      <section className={`break-inside-avoid ${show("months")}`}>
        <h3 className="mb-1 text-sm font-semibold text-slate-800">Month by month</h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-2 pr-2">Month</th>
                <th className="py-2 pr-2 text-right">Spend</th>
                <th className="py-2 pr-2 text-right">Leads</th>
                <th className="py-2 pr-2 text-right">Won</th>
                <th className="py-2 pr-2 text-right">Lost</th>
                <th className="py-2 pr-2 text-right">Open</th>
                {hasRemoved && <th className="py-2 pr-2 text-right">Deleted</th>}
                <th className="py-2 pr-2 text-right">Cost/lead</th>
                <th className="py-2 pr-2 text-right">Win rate</th>
                <th className="py-2 pr-2 text-right">Cost/win</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {months.map((m) => (
                <tr key={m.m}>
                  <td className="py-1.5 pr-2">{monthLabel(m.m)}</td>
                  <td className="py-1.5 pr-2 text-right">{inr(spendOf(m))}</td>
                  <td className="py-1.5 pr-2 text-right">{n(m.leads)}</td>
                  <td className="py-1.5 pr-2 text-right">{n(m.won)}</td>
                  <td className="py-1.5 pr-2 text-right">{n(m.lost)}{n(m.junk) ? <span className="text-xs text-slate-500"> ({n(m.junk)} junk)</span> : ""}</td>
                  <td className="py-1.5 pr-2 text-right">{n(m.open)}</td>
                  {hasRemoved && <td className="py-1.5 pr-2 text-right">{n(m.removed)}</td>}
                  <td className="py-1.5 pr-2 text-right">{n(m.leads) ? money(spendOf(m) / n(m.leads)) : "–"}</td>
                  <td className="py-1.5 pr-2 text-right">{n(m.leads) ? pct(n(m.won) / n(m.leads)) : "–"}</td>
                  <td className="py-1.5 pr-2 text-right">{n(m.won) ? money(spendOf(m) / n(m.won)) : "–"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-slate-300 font-semibold">
              <tr>
                <td className="py-1.5 pr-2">Total</td>
                <td className="py-1.5 pr-2 text-right">{inr(tot.spend)}</td>
                <td className="py-1.5 pr-2 text-right">{tot.leads}</td>
                <td className="py-1.5 pr-2 text-right">{tot.won}</td>
                <td className="py-1.5 pr-2 text-right">{tot.lost}</td>
                <td className="py-1.5 pr-2 text-right">{tot.open}</td>
                {hasRemoved && <td className="py-1.5 pr-2 text-right">{tot.removed}</td>}
                <td className="py-1.5 pr-2 text-right">{money(cpl)}</td>
                <td className="py-1.5 pr-2 text-right">{pct(rate)}</td>
                <td className="py-1.5 pr-2 text-right">{money(cpw)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Leads count in the month they came in (India time), including junk and deleted ones, because they were paid for.
          Leads not from ads in these months: {n(report.crm.not_ads)}. All leads in the CRM in these months: {n(report.crm.total)}.
        </p>
      </section>

      {campaign || campRows.length === 0 ? (
        <section className={show("campaigns")}>
          <h3 className="mb-1 text-sm font-semibold text-slate-800">Campaigns compared</h3>
          <Alert tone="info">
            {campaign ? <>Showing one campaign. <button className="underline" onClick={() => setCampaign("")}>Show all ads</button> to compare campaigns.</> : "No campaigns with spend or leads in these months."}
          </Alert>
        </section>
      ) : (
        <section className={`break-inside-avoid ${show("campaigns")}`}>
          <h3 className="mb-1 text-sm font-semibold text-slate-800">Campaigns compared</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="text-left text-xs text-slate-500">
                <tr>
                  {th("name", "Campaign", false)}
                  {th("spend", "Spend")}
                  {th("leads", "Leads")}
                  {th("cpl", "Cost/lead")}
                  {th("won", "Won")}
                  {th("rate", "Win rate")}
                  {th("cpw", "Cost/win")}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {campRows.map((c) => (
                  <tr key={c.id}>
                    <td className="py-1.5 pr-2">
                      <button className="text-left text-brand-700 hover:underline print:text-slate-800" onClick={() => setCampaign(c.id)}>{c.name}</button>
                      <span className="ml-1 text-xs text-slate-500">{PLATFORMS.find(([k]) => k === c.platform)?.[1].split(" ")[0]}</span>
                    </td>
                    <td className="py-1.5 pr-2 text-right">{inr(spendOf(c))}</td>
                    <td className="py-1.5 pr-2 text-right">{n(c.leads)}</td>
                    <td className="py-1.5 pr-2 text-right">{n(c.leads) ? money(spendOf(c) / n(c.leads)) : "–"}</td>
                    <td className="py-1.5 pr-2 text-right">{n(c.won)}</td>
                    <td className="py-1.5 pr-2 text-right">{n(c.leads) ? pct(n(c.won) / n(c.leads)) : "–"}</td>
                    <td className="py-1.5 pr-2 text-right">{n(c.won) ? money(spendOf(c) / n(c.won)) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );

  const fyOptions = Array.from({ length: 4 }, (_, i) => addMonthsIso(fyStartOf(today), -12 * i));

  return (
    <>
      <style>{PRINT_CSS}</style>
      <Card
        title="Ad spend vs leads"
        actions={
          <div className="flex gap-2 print:hidden">
            <Button variant="secondary" onClick={exportExcel} disabled={!report}>Excel</Button>
            <Button variant="secondary" onClick={() => window.print()} disabled={!report}>PDF</Button>
          </div>
        }
      >
        <div className="mb-4 flex flex-wrap items-center gap-2 print:hidden">
          <Select className="w-auto!" value={view} onChange={(e) => setView(e.target.value as "monthly" | "yearly")} aria-label="View">
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
          </Select>
          {view === "monthly" ? (
            <>
              <Input type="month" className="w-auto!" value={fromM} max={today.slice(0, 7)} onChange={(e) => e.target.value && setFromM(e.target.value)} aria-label="From month" />
              <span className="text-sm text-slate-500">to</span>
              <Input type="month" className="w-auto!" value={toM} max={today.slice(0, 7)} onChange={(e) => e.target.value && setToM(e.target.value)} aria-label="To month" />
            </>
          ) : (
            <Select className="w-auto!" value={fy} onChange={(e) => setFy(e.target.value)} aria-label="Financial year">
              {fyOptions.map((f) => (
                <option key={f} value={f}>FY {f.slice(0, 4)}-{String(Number(f.slice(2, 4)) + 1).padStart(2, "0")} (Apr–Mar)</option>
              ))}
            </Select>
          )}
          <Select className="w-auto!" value={campaign} onChange={(e) => setCampaign(e.target.value)} aria-label="Campaign">
            <option value="">All ads</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}{c.is_active ? "" : " (off)"}</option>)}
          </Select>
          <Select className="w-auto!" value={platform} onChange={(e) => setPlatform(e.target.value)} aria-label="Platform">
            <option value="">All platforms</option>
            {PLATFORMS.map(([k, l]) => <option key={k} value={k}>{l.split(" ")[0]}</option>)}
          </Select>
          {branches.length > 1 && (
            <Select className="w-auto!" value={branch} onChange={(e) => setBranch(e.target.value)} aria-label="Branch">
              <option value="">All branches</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          )}
          <label className="flex items-center gap-1.5 text-sm text-slate-700">
            <input type="checkbox" checked={withGst} onChange={(e) => setWithGst(e.target.checked)} /> Include GST
          </label>
        </div>
        <p className="mb-3 text-xs text-slate-500">
          {campaignName} · {periodName} · spend {withGst ? "with" : "before"} GST
          {campaign && <> · <button className="text-brand-700 hover:underline" onClick={() => setCampaign("")}>Show all ads</button></>}
        </p>
        {error && <Alert>{error}</Alert>}
        {loading && !report ? <Spinner /> : <div className={loading ? "opacity-60 transition-opacity" : ""}>{body}</div>}
      </Card>
      {report &&
        createPortal(
          <div id="ad-print-root">
            <div className="space-y-2 text-slate-800">
              <div className="flex justify-between border-b border-slate-200 pb-1">
                <div className="font-semibold">{workspace.name} · Ad spend vs leads · {campaignName}</div>
                <div className="text-xs">{periodName} · spend {withGst ? "with" : "before"} GST</div>
              </div>
              {body}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

const PRINT_CSS = `
#ad-print-root { display: none; }
@media print {
  @page { size: A4 landscape; margin: 8mm; }
  body > *:not(#ad-print-root) { display: none !important; }
  #ad-print-root { display: block !important; font-size: 9.5pt; }
  #ad-print-root * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}`;
