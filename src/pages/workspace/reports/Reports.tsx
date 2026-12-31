import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router";
import { supabase } from "../../../lib/supabase";
import { useWorkspace } from "../../../lib/workspace";
import { useMembers } from "../../../lib/members";
import { useBranches } from "../../../lib/branches";
import { date, inr } from "../../../lib/format";
import { Alert, Button, Card, Empty, Input, Select, Spinner } from "../../../components/ui";
import { downloadCsv, groupRows, todayIst, type Col, type Ctx, type Result, type Row } from "./engine";
import { REPORTS } from "./reports";
import AccountantExports from "./AccountantExports";

function fyStart(iso: string) {
  const [y, m] = iso.split("-").map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
}
function addMonths(iso: string, n: number) {
  const d = new Date(`${iso.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}
function lastDay(iso: string) {
  return new Date(Date.parse(addMonths(iso, 1)) - 86400e3).toISOString().slice(0, 10);
}
const PRESETS: [string, string, () => [string, string]][] = [
  ["today", "Today", () => [todayIst(), todayIst()]],
  ["month", "This month", () => [todayIst().slice(0, 8) + "01", todayIst()]],
  ["last", "Last month", () => [addMonths(todayIst(), -1), lastDay(addMonths(todayIst(), -1))]],
  ["quarter", "Last 3 months", () => [addMonths(todayIst(), -2), todayIst()]],
  ["fy", "This financial year", () => [fyStart(todayIst()), todayIst()]],
  ["lastfy", "Last financial year", () => [addMonths(fyStart(todayIst()), -12), new Date(Date.parse(fyStart(todayIst())) - 86400e3).toISOString().slice(0, 10)]],
];

// Reports every plan gets; the rest come with Pro Agency and Enterprise.
const BASIC = new Set(["leads", "followups", "sales", "invoices", "collections", "outstanding", "expenses", "gst"]);

const fmt = (c: Col, v: unknown) => {
  if (v == null || v === "") return "";
  if (c.money) return inr(Number(v));
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return date(String(v));
  return String(v);
};

export default function Reports() {
  const { workspace, isAdmin, role, hasModule } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const people = useMembers(workspace.id);
  const { branches } = useBranches(workspace.id);
  const [memberBranch, setMemberBranch] = useState<Map<string, string | null> | null>(null);
  const [clients, setClients] = useState<Map<string, string>>(new Map());
  const reportId = params.get("r") || "sales";
  const accountant = reportId === "accountant";
  const report = REPORTS.find((r) => r.id === reportId) ?? REPORTS[0];
  const isLocked = (id: string) => !hasModule("sales_pro") && !BASIC.has(id);
  const locked = !accountant && isLocked(report.id);
  const [preset, setPreset] = useState("month");
  const [range, setRange] = useState<{ from: string; to: string }>(() => {
    const [from, to] = PRESETS[1][2]();
    return { from, to };
  });
  const [branch, setBranch] = useState("");
  const [staff, setStaff] = useState("");
  const [groupId, setGroupId] = useState("");
  const [drill, setDrill] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      const [{ data: m }, { data: c }] = await Promise.all([
        supabase.from("workspace_members").select("user_id, branch_id").eq("workspace_id", workspace.id),
        supabase.from("clients").select("id, company_name").eq("workspace_id", workspace.id),
      ]);
      setMemberBranch(new Map((m ?? []).map((x) => [x.user_id, x.branch_id])));
      setClients(new Map((c ?? []).map((x) => [x.id, x.company_name])));
    })();
  }, [workspace.id]);

  const ctx: Ctx | null = useMemo(() => {
    if (!memberBranch) return null;
    return {
      ws: workspace.id,
      from: range.from,
      to: range.to,
      branch,
      staff,
      memberBranch,
      today: todayIst(),
      name: (id) => (id && people.find((p) => p.user_id === id)?.full_name) || "",
      clientName: (id) => (id && clients.get(id)) || "",
      branchName: (id) => (id && branches.find((b) => b.id === id)?.name) || "",
    };
  }, [workspace.id, range, branch, staff, memberBranch, people, clients, branches]);

  useEffect(() => {
    if (!ctx || accountant || locked) return;
    let off = false;
    setLoading(true);
    setError("");
    report
      .load(ctx)
      .then((r) => {
        if (off) return;
        setResult(r);
        setGroupId((gid) => (r.groups.some((x) => x.id === gid) ? gid : r.groups[0]?.id ?? ""));
        setDrill(null);
      })
      .catch((e: Error) => !off && setError(e.message))
      .finally(() => !off && setLoading(false));
    return () => {
      off = true;
    };
  }, [ctx, report, accountant, locked]);

  if (!isAdmin && role !== null)
    return (
      <Card title="Reports">
        <p className="text-sm text-slate-500">Only company owners and admins can see reports.</p>
      </Card>
    );

  const sections = (["Leads", "Sales", "Money", "Team"] as const).map((s) => ({
    s,
    list: REPORTS.filter((r) => r.section === s && (s === "Leads" ? hasModule("leads") : s === "Team" ? true : hasModule("invoicing"))),
  }));
  const group = result?.groups.find((x) => x.id === groupId);
  const grouped = result && group ? groupRows(result.rows, group, result.sum) : null;
  const detail = result ? (drill !== null && group ? result.rows.filter((r) => (group.key(r) || "(none)") === drill) : result.rows) : [];
  const sumCols: Col[] = (result?.sum ?? []).map((k) => result!.cols.find((c) => c.key === k) ?? { key: k, label: ({ won: "Won", lost: "Lost", qty: "Qty", net: "Net", value: "Value", total: "Total" } as Record<string, string>)[k] ?? k.replace(/_/g, " "), money: !["qty", "won", "lost"].includes(k), num: ["qty", "won", "lost"].includes(k) });

  const exportCsv = () => {
    if (!result) return;
    const name = `${report.id}-${range.from}-${range.to}`;
    if (grouped && drill === null)
      downloadCsv(`${name}-by-${group!.id}.csv`, [group!.label, "Count", ...sumCols.map((c) => c.label)], grouped.map((x) => [x.key, x.count, ...sumCols.map((c) => x.sums[c.key])]));
    else downloadCsv(`${name}.csv`, result.cols.map((c) => c.label), detail.map((r) => result.cols.map((c) => r[c.key])));
  };

  const table = (rows: Row[], cols: Col[]) => (
    <table className="w-full min-w-[560px] text-sm">
      <thead className="text-left text-xs text-slate-500">
        <tr>
          {cols.map((c) => (
            <th key={c.key} className={`py-2 pr-2 ${c.money || c.num ? "text-right" : ""}`}>{c.label}</th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {rows.slice(0, 1000).map((r, i) => (
          <tr key={i}>
            {cols.map((c, j) => (
              <td key={c.key} className={`py-1.5 pr-2 ${c.money || c.num ? "text-right" : ""}`}>
                {j === 0 && r._link ? (
                  <Link className="text-brand-700 hover:underline" to={`/w/${workspace.slug}/${r._link}`}>{fmt(c, r[c.key])}</Link>
                ) : (
                  fmt(c, r[c.key])
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {cols.some((c) => c.money) && rows.length > 1 && (
        <tfoot className="border-t border-slate-300 font-medium">
          <tr>
            {cols.map((c, j) => (
              <td key={c.key} className={`py-1.5 pr-2 ${c.money || c.num ? "text-right" : ""}`}>
                {j === 0 ? "Total" : c.money ? inr(rows.reduce((s, r) => s + Number(r[c.key] ?? 0), 0)) : ""}
              </td>
            ))}
          </tr>
        </tfoot>
      )}
    </table>
  );

  const body = result && (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {result.tiles.map((t) => (
          <div key={t.label} className="rounded-md bg-slate-50 p-3 ring-1 ring-slate-200">
            <div className="text-xs text-slate-500">{t.label}</div>
            <div className={`text-base font-semibold ${t.tone ?? ""}`}>{t.value}</div>
          </div>
        ))}
      </div>
      {result.note && <p className="text-xs text-slate-500">{result.note}</p>}
      {grouped && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-2 pr-2">{group!.label}</th>
                <th className="py-2 pr-2 text-right">Count</th>
                {sumCols.map((c) => (
                  <th key={c.key} className="py-2 pr-2 text-right">{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {grouped.map((x) => (
                <tr key={x.key} className={drill === x.key ? "bg-brand-50" : ""}>
                  <td className="py-1.5 pr-2">
                    <button className="text-left text-brand-700 hover:underline print:text-slate-800" onClick={() => setDrill(drill === x.key ? null : x.key)}>
                      {/^\d{4}-\d{2}(-\d{2})?$/.test(x.key) ? (x.key.length === 7 ? new Date(`${x.key}-01`).toLocaleDateString("en-IN", { month: "short", year: "numeric" }) : date(x.key)) : x.key}
                    </button>
                  </td>
                  <td className="py-1.5 pr-2 text-right">{x.count}</td>
                  {sumCols.map((c) => (
                    <td key={c.key} className="py-1.5 pr-2 text-right">{c.num ? x.sums[c.key] : inr(x.sums[c.key])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div>
        <div className="mb-1 flex items-center justify-between text-sm font-medium">
          <span>
            {drill !== null ? `${group?.label}: ${drill}` : "All records"} · {detail.length}
          </span>
          {drill !== null && (
            <button className="text-xs text-brand-700 hover:underline print:hidden" onClick={() => setDrill(null)}>Show all</button>
          )}
        </div>
        {detail.length ? <div className="overflow-x-auto">{table(detail, result.cols)}</div> : <Empty>Nothing in these dates.</Empty>}
        {detail.length > 1000 && <p className="mt-1 text-xs text-slate-500">Showing the first 1,000 rows. Download the file for all of them.</p>}
      </div>
    </div>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
      <nav className="space-y-3 print:hidden">
        <Select className="lg:hidden" value={accountant ? "accountant" : report.id} onChange={(e) => setParams({ r: e.target.value })} aria-label="Report">
          {sections.map(({ s, list }) =>
            list.length ? (
              <optgroup key={s} label={s}>
                {list.map((r) => (
                  <option key={r.id} value={r.id}>{r.title}{isLocked(r.id) ? " (Pro)" : ""}</option>
                ))}
              </optgroup>
            ) : null,
          )}
          {hasModule("invoicing") && (
            <optgroup label="Accountant">
              <option value="accountant">GSTR-1, registers & Tally</option>
            </optgroup>
          )}
        </Select>
        {sections.map(({ s, list }) =>
          list.length ? (
            <div key={s} className="hidden lg:block">
              <div className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{s}</div>
              {list.map((r) => (
                <button
                  key={r.id}
                  onClick={() => setParams({ r: r.id })}
                  className={`block w-full rounded-md px-2 py-1.5 text-left text-sm ${r.id === report.id ? "bg-brand-700 text-white" : "text-slate-700 hover:bg-slate-100"}`}
                >
                  {r.title}
                  {isLocked(r.id) && <span className="ml-1 rounded bg-slate-200 px-1 text-[10px] font-semibold text-slate-600">PRO</span>}
                </button>
              ))}
            </div>
          ) : null,
        )}
        {hasModule("invoicing") && (
          <div className="hidden lg:block">
            <div className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Accountant</div>
            <button
              onClick={() => setParams({ r: "accountant" })}
              className={`block w-full rounded-md px-2 py-1.5 text-left text-sm ${accountant ? "bg-brand-700 text-white" : "text-slate-700 hover:bg-slate-100"}`}
            >
              GSTR-1, registers & Tally
            </button>
          </div>
        )}
        {hasModule("leads") && (
          <Link to={`/w/${workspace.slug}/ad-report`} className="block rounded-md px-2 py-1.5 text-sm font-medium text-brand-700 hover:bg-slate-100">
            Ad spend vs leads ›
          </Link>
        )}
        <p className="hidden px-2 text-xs text-slate-500 lg:block">Customer ledgers are on Payments › Customer balances.</p>
      </nav>
      {accountant ? (
        <AccountantExports />
      ) : locked ? (
        <Card title={report.title}>
          <p className="text-sm text-slate-600">This report is part of the Pro Agency and Enterprise plans. Ask us to move your company to one of them to see it.</p>
        </Card>
      ) : (
      <Card
        title={report.title}
        actions={
          <div className="flex gap-2 print:hidden">
            <Button variant="secondary" onClick={exportCsv} disabled={!result}>Excel (CSV)</Button>
            <Button variant="secondary" onClick={() => window.print()} disabled={!result}>PDF</Button>
          </div>
        }
      >
        <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
          {!report.noDates && (
            <>
              <Select
                className="w-auto"
                value={preset}
                onChange={(e) => {
                  setPreset(e.target.value);
                  const p = PRESETS.find((x) => x[0] === e.target.value);
                  if (p) {
                    const [from, to] = p[2]();
                    setRange({ from, to });
                  }
                }}
                aria-label="Dates"
              >
                {PRESETS.map(([k, l]) => (
                  <option key={k} value={k}>{l}</option>
                ))}
                <option value="custom">Custom dates</option>
              </Select>
              <Input type="date" className="w-auto" value={range.from} onChange={(e) => { setPreset("custom"); setRange({ ...range, from: e.target.value }); }} aria-label="From" />
              <Input type="date" className="w-auto" value={range.to} onChange={(e) => { setPreset("custom"); setRange({ ...range, to: e.target.value }); }} aria-label="To" />
            </>
          )}
          {branches.length > 1 && (
            <Select className="w-auto" value={branch} onChange={(e) => setBranch(e.target.value)} aria-label="Branch">
              <option value="">All branches</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </Select>
          )}
          <Select className="w-auto" value={staff} onChange={(e) => setStaff(e.target.value)} aria-label="Staff">
            <option value="">All staff</option>
            {people.filter((p) => p.is_active).map((p) => (
              <option key={p.user_id} value={p.user_id}>{p.full_name}</option>
            ))}
          </Select>
          {result && result.groups.length > 0 && (
            <Select className="w-auto" value={groupId} onChange={(e) => { setGroupId(e.target.value); setDrill(null); }} aria-label="Group by">
              {result.groups.map((x) => (
                <option key={x.id} value={x.id}>By {x.label.toLowerCase()}</option>
              ))}
            </Select>
          )}
        </div>
        <p className="mb-3 text-xs text-slate-500">
          Date used: {report.dateUsed}
          {!report.noDates && ` · ${date(range.from)} to ${date(range.to)}`}
          {grouped && " · Click a row to see its records."}
        </p>
        {error && <Alert>{error}</Alert>}
        {loading || !result ? <Spinner /> : body}
      </Card>
      )}
      {result && !accountant && !locked &&
        createPortal(
          <div id="quote-print-root">
            <div className="quote-doc space-y-2 text-slate-800">
              <div className="flex justify-between border-b border-slate-200 pb-1">
                <div className="font-semibold">{workspace.name} · {report.title}</div>
                <div className="text-xs">{report.noDates ? `As of ${date(todayIst())}` : `${date(range.from)} to ${date(range.to)}`}</div>
              </div>
              {body}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
