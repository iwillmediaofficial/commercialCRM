import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { useWorkspace } from "../../../lib/workspace";
import { useBranches } from "../../../lib/branches";
import { useGstStates, validGstin } from "../../../lib/gst";
import { date, inr } from "../../../lib/format";
import { Alert, Button, Card, Field, Input, Select, Spinner } from "../../../components/ui";
import { todayIst } from "./engine";
import {
  B2CL_LIMIT, DEFAULT_LEDGERS, LEDGER_LABELS, checks, gstr1, loadData, purchaseRegister, receiptRegister, salesRegister, tallyFiles,
  type Data, type Ledgers, type Sheet,
} from "./accountant";

function monthEnd(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
function lastMonth() {
  const [y, m] = todayIst().split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}

async function saveXlsx(file: string, sheets: Sheet[]) {
  // Loaded only when a file is made.
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  await writeXlsxFile(
    sheets.map((s) => ({
      sheet: s.name.slice(0, 31),
      data: [s.head.map((h) => ({ value: h, fontWeight: "bold" as const })), ...s.rows.map((r) => r.map((c) => (c === null || c === "" ? null : c)))],
      columns: s.head.map((h) => ({ width: Math.min(40, Math.max(10, h.length + 2)) })),
      stickyRowsCount: 1,
    })),
    { worker: false },
  ).toFile(file);
}
function saveText(file: string, text: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = file;
  a.click();
}

export default function AccountantExports() {
  const { workspace, canWrite } = useWorkspace();
  const { branches } = useBranches(workspace.id);
  const states = useGstStates();
  const [mode, setMode] = useState<"month" | "custom">("month");
  const [ym, setYm] = useState(lastMonth);
  const [range, setRange] = useState({ from: `${lastMonth()}-01`, to: monthEnd(lastMonth()) });
  const [mainGstin, setMainGstin] = useState<string | null>(null);
  const [gstin, setGstin] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [ledgers, setLedgers] = useState<Ledgers>(DEFAULT_LEDGERS);
  const [showLedgers, setShowLedgers] = useState(false);
  const [saved, setSaved] = useState("");

  const from = mode === "month" ? `${ym}-01` : range.from;
  const to = mode === "month" ? monthEnd(ym) : range.to;

  useEffect(() => {
    supabase.from("workspace_settings").select("gstin, tally_ledgers").eq("workspace_id", workspace.id).maybeSingle().then(({ data: s }) => {
      setMainGstin((s?.gstin ?? "").toUpperCase());
      const t = (s?.tally_ledgers ?? {}) as Partial<Ledgers>;
      setLedgers({ ...DEFAULT_LEDGERS, ...Object.fromEntries(Object.entries(t).filter(([, v]) => typeof v === "string" && v.trim())) });
    });
  }, [workspace.id]);

  // Each GSTIN files its own return; a branch can have its own.
  const gstins = useMemo(() => {
    const set = new Set<string>();
    if (mainGstin) set.add(mainGstin);
    for (const b of branches) if (b.gstin) set.add(b.gstin.toUpperCase());
    return [...set];
  }, [mainGstin, branches]);
  const chosen = gstins.length > 1 ? gstin || gstins[0] : "";

  useEffect(() => {
    if (mainGstin === null || !states.length || from > to) return;
    let off = false;
    setLoading(true);
    setError("");
    loadData(workspace.id, from, to, chosen, states)
      .then((d) => !off && setData(d))
      .catch((e: Error) => !off && setError(e.message))
      .finally(() => !off && setLoading(false));
    return () => {
      off = true;
    };
  }, [workspace.id, from, to, chosen, mainGstin, states]);

  const g = useMemo(() => (data ? gstr1(data) : null), [data]);
  const issues = useMemo(() => (data ? checks(data) : []), [data]);
  const tag = `${from}-to-${to}${chosen ? `-${chosen}` : ""}`;

  const run = (key: string, fn: () => Promise<void> | void) => async () => {
    setBusy(key);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  const saveLedgers = async () => {
    const clean = Object.fromEntries(Object.entries(ledgers).map(([k, v]) => [k, v.trim() || DEFAULT_LEDGERS[k as keyof Ledgers]]));
    const { error } = await supabase.from("workspace_settings").update({ tally_ledgers: clean }).eq("workspace_id", workspace.id);
    if (error) return setError(error.message);
    setLedgers(clean as Ledgers);
    setSaved("Ledger names saved.");
    setTimeout(() => setSaved(""), 3000);
  };

  const sales = data?.invoices.length ?? 0;
  return (
    <Card title="Files for your accountant">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select className="w-auto" value={mode} onChange={(e) => setMode(e.target.value as "month" | "custom")} aria-label="Period type">
          <option value="month">One month (GST return)</option>
          <option value="custom">Custom dates</option>
        </Select>
        {mode === "month" ? (
          <Input type="month" className="w-auto" value={ym} max={todayIst().slice(0, 7)} onChange={(e) => e.target.value && setYm(e.target.value)} aria-label="Month" />
        ) : (
          <>
            <Input type="date" className="w-auto" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} aria-label="From" />
            <Input type="date" className="w-auto" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} aria-label="To" />
          </>
        )}
        {gstins.length > 1 && (
          <Select className="w-auto" value={chosen} onChange={(e) => setGstin(e.target.value)} aria-label="GSTIN">
            {gstins.map((x) => (
              <option key={x} value={x}>GSTIN {x}</option>
            ))}
          </Select>
        )}
      </div>
      <p className="mb-3 text-xs text-slate-500">
        {date(from)} to {date(to)} · by invoice, note, receipt and expense date · drafts and cancelled invoices are left out (cancelled ones are counted in Documents issued).
      </p>
      {error && <Alert>{error}</Alert>}
      {loading || !data || !g ? (
        <Spinner />
      ) : (
        <div className="space-y-5">
          <section>
            <h3 className="mb-2 text-sm font-semibold">GSTR-1</h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr><th className="py-1.5 pr-2">Table</th><th className="py-1.5 pr-2 text-right">Documents</th><th className="py-1.5 pr-2 text-right">Taxable value</th><th className="py-1.5 pr-2 text-right">GST</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {g.summary.map((s) => (
                    <tr key={s.section}>
                      <td className="py-1.5 pr-2">{s.section}</td>
                      <td className="py-1.5 pr-2 text-right">{s.count}</td>
                      <td className="py-1.5 pr-2 text-right">{inr(s.taxable)}</td>
                      <td className="py-1.5 pr-2 text-right">{inr(s.tax)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Inter-state sales to unregistered buyers above {inr(B2CL_LIMIT)} go in B2C large; small B2C credit notes are taken off B2C small. Lines at 0% GST and bills of supply go in the nil rated / exempt table. HSN summary is split B2B / B2C, rate-wise.
            </p>
            {issues.length > 0 && (
              <div className="mt-3 rounded-md bg-amber-50 p-3 text-sm ring-1 ring-amber-200">
                <div className="mb-1 font-medium text-amber-900">Check these first ({issues.length})</div>
                <ul className="max-h-48 list-disc space-y-0.5 overflow-y-auto pl-5 text-amber-900">
                  {issues.slice(0, 100).map((c, k) => (
                    <li key={k}>{c.number && <b>{c.number}: </b>}{c.what}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button disabled={!!busy || !sales} onClick={run("gstr1", () => saveXlsx(`GSTR-1-${tag}.xlsx`, g.sheets))}>{busy === "gstr1" ? "Making…" : "GSTR-1 workbook (Excel)"}</Button>
            </div>
            <p className="mt-1 text-xs text-slate-500">Sheets b2b, b2cl, b2cs, cdnr, cdnur, exemp, hsn(b2b), hsn(b2c) and docs, with the same columns as the GST offline tool, so your accountant can copy them in. Always check the figures before filing.</p>
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold">Registers</h3>
            <div className="grid grid-cols-3 gap-2 text-sm">
              <div className="rounded-md bg-slate-50 p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-500">Sales and notes</div><div className="font-semibold">{sales}</div></div>
              <div className="rounded-md bg-slate-50 p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-500">Receipts and refunds</div><div className="font-semibold">{data.receipts.length}</div></div>
              <div className="rounded-md bg-slate-50 p-3 ring-1 ring-slate-200"><div className="text-xs text-slate-500">Approved expenses</div><div className="font-semibold">{data.expenses.length}</div></div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" disabled={!!busy} onClick={run("sales", () => saveXlsx(`Sales-register-${tag}.xlsx`, [salesRegister(data)]))}>Sales register</Button>
              <Button variant="secondary" disabled={!!busy} onClick={run("purchase", () => saveXlsx(`Purchase-register-${tag}.xlsx`, [purchaseRegister(data)]))}>Purchase / expense register</Button>
              <Button variant="secondary" disabled={!!busy} onClick={run("all", () => saveXlsx(`Accounts-${tag}.xlsx`, [salesRegister(data), receiptRegister(data), purchaseRegister(data)]))}>All three in one file</Button>
            </div>
            <p className="mt-1 text-xs text-slate-500">Sales register has one row per invoice per GST rate; credit notes are minus. Purchase register is your approved expenses with the vendor's GSTIN and bill number.</p>
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold">Tally</h3>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={!!busy} onClick={run("tm", () => saveText(`Tally-masters-${tag}.xml`, tallyFiles(data, ledgers).masters, "application/xml"))}>1. Ledgers (masters)</Button>
              <Button variant="secondary" disabled={!!busy} onClick={run("tv", () => saveText(`Tally-vouchers-${tag}.xml`, tallyFiles(data, ledgers).vouchers, "application/xml"))}>2. Vouchers</Button>
              <Button variant="secondary" onClick={() => setShowLedgers(!showLedgers)}>{showLedgers ? "Hide ledger names" : "Ledger names"}</Button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              In TallyPrime: Import › Masters with file 1, then Import › Transactions with file 2. Sales, credit and debit notes, receipts, refunds and expenses come in as vouchers. Try it on a copy of your company first.
            </p>
            {showLedgers && (
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {LEDGER_LABELS.map(([k, label]) => (
                  <Field key={k} label={label}>
                    <Input value={ledgers[k]} maxLength={100} disabled={!canWrite} onChange={(e) => setLedgers({ ...ledgers, [k]: e.target.value })} />
                  </Field>
                ))}
                <div className="sm:col-span-2 flex items-center gap-2">
                  {canWrite && <Button onClick={saveLedgers}>Save ledger names</Button>}
                  {saved && <span className="text-sm text-green-700">{saved}</span>}
                  <span className="text-xs text-slate-500">Use the names your accountant has in Tally. Expense categories become ledgers of the same name.</span>
                </div>
              </div>
            )}
          </section>
          {!validGstin(data.gstin) && <p className="text-xs text-slate-500">Without a GSTIN only the registers and Tally files are useful.</p>}
          <p className="text-xs text-slate-500">E-invoice (IRN) upload will come later.</p>
        </div>
      )}
    </Card>
  );
}
