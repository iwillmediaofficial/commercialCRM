import { supabase } from "../../../lib/supabase";

export type Val = string | number | null | undefined;
export type Row = Record<string, Val> & { _link?: string };
export type Col = { key: string; label: string; money?: boolean; num?: boolean };
export type Grouping = { id: string; label: string; key: (r: Row) => string; sort?: "label" | "value" };
export type Tile = { label: string; value: string; tone?: string };
export type Result = {
  tiles: Tile[];
  cols: Col[];
  rows: Row[];
  groups: Grouping[];
  sum: string[]; // keys summed in the grouped view
  note?: string;
};
export type Ctx = {
  ws: string;
  from: string;
  to: string;
  branch: string;
  staff: string;
  memberBranch: Map<string, string | null>;
  name: (id: string | null | undefined) => string;
  clientName: (id: string | null | undefined) => string;
  branchName: (id: string | null | undefined) => string;
  today: string;
};

export const round2 = (n: number) => Math.round(n * 100) / 100;

export function istDate(ts: string | null | undefined) {
  if (!ts) return "";
  return new Date(Date.parse(ts) + 5.5 * 3600e3).toISOString().slice(0, 10);
}
export function todayIst() {
  return istDate(new Date().toISOString());
}
export const startTs = (d: string) => `${d}T00:00:00+05:30`;
export const endTs = (d: string) => `${d}T23:59:59.999+05:30`;
export const month = (d: string | null | undefined) => (d ? d.slice(0, 7) : "");

export function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400e3);
}

// Supabase returns 1000 rows at most per call; page through.
export async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const out: T[] = [];
  for (let page = 0; page < 50; page++) {
    const { data, error } = await build(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export async function inChunks<T>(ids: string[], build: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await build(ids.slice(i, i + 150));
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
  }
  return out;
}

export function groupRows(rows: Row[], g: Grouping, sum: string[]) {
  const map = new Map<string, { key: string; count: number; sums: Record<string, number>; rows: Row[] }>();
  for (const r of rows) {
    const k = g.key(r) || "(none)";
    const e = map.get(k) ?? { key: k, count: 0, sums: Object.fromEntries(sum.map((s) => [s, 0])), rows: [] };
    e.count++;
    for (const s of sum) e.sums[s] = round2(e.sums[s] + Number(r[s] ?? 0));
    e.rows.push(r);
    map.set(k, e);
  }
  const list = [...map.values()];
  if (g.sort === "label") list.sort((a, b) => a.key.localeCompare(b.key));
  else list.sort((a, b) => (sum[0] ? b.sums[sum[0]] - a.sums[sum[0]] : b.count - a.count));
  return list;
}

export function downloadCsv(name: string, head: string[], rows: Val[][]) {
  const esc = (v: Val) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // BOM so Excel opens ₹ and Malayalam text correctly.
  const blob = new Blob(["\ufeff" + [head, ...rows].map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
}

export { supabase };
