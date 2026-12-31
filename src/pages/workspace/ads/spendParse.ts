// Reading a Meta Ads Manager (or Google Ads) export in the browser: one row per
// campaign per day (or per month). Nothing here talks to the server.
import { readFile, norm } from "../leads/leadImportParse";

export type SpendRow = { row: number; campaign: string; start: string; end: string; amount: number };
export type SpendFile = { rows: SpendRow[]; skipped: { row: number; reason: string }[]; columns: { campaign: string; date: string; amount: string } };

const pick = (headers: string[], test: (h: string) => boolean) => headers.findIndex((h) => test(norm(h)));

export async function readSpendFile(file: File): Promise<SpendFile> {
  let sheet;
  try {
    sheet = await readFile(file);
  } catch (e) {
    const msg = (e as Error).message;
    throw new Error(msg.includes("no leads") ? "The file has no rows in it." : msg);
  }
  const { headers, rows } = sheet;
  const iCampaign = (() => {
    const exact = pick(headers, (h) => h === "campaign_name" || h === "campaign");
    return exact >= 0 ? exact : pick(headers, (h) => h.startsWith("campaign_name") || h === "campaign_title");
  })();
  const iDay = pick(headers, (h) => h === "day" || h === "date" || h === "reporting_date");
  const iStart = pick(headers, (h) => h === "reporting_starts" || h === "start_date" || h === "starts" || h === "reporting_start");
  const iEnd = pick(headers, (h) => h === "reporting_ends" || h === "end_date" || h === "ends" || h === "reporting_end");
  const iAmount = (() => {
    const a = pick(headers, (h) => h.startsWith("amount_spent"));
    return a >= 0 ? a : pick(headers, (h) => h === "cost" || h === "spend" || h === "amount" || h.startsWith("cost_inr"));
  })();

  if (iCampaign < 0) throw new Error('No "Campaign name" column found. In Ads Manager, export the Campaigns tab.');
  if (iAmount < 0) throw new Error('No "Amount spent" column found. Add the Amount spent column in Ads Manager before exporting.');
  if (iDay < 0 && (iStart < 0 || iEnd < 0))
    throw new Error('No dates found. In Ads Manager pick Breakdown > By time > Day (or Month), or include "Reporting starts" and "Reporting ends".');

  const out: SpendRow[] = [];
  const skipped: { row: number; reason: string }[] = [];
  rows.forEach((r, i) => {
    const line = i + 2;
    const campaign = (r[iCampaign] ?? "").trim();
    const amountText = (r[iAmount] ?? "").trim();
    if (!campaign || /^(total|results from|all campaigns)/i.test(campaign)) {
      if (amountText) skipped.push({ row: line, reason: "Total row, not a campaign" });
      return;
    }
    if (amountText === "") {
      skipped.push({ row: line, reason: "No amount spent" });
      return;
    }
    const amount = Number(amountText.replace(/[₹,\s]|INR|Rs\.?/gi, ""));
    if (!isFinite(amount) || amount < 0) {
      skipped.push({ row: line, reason: `Amount "${amountText}" isn't a number` });
      return;
    }
    const start = toIso(iDay >= 0 ? r[iDay] : r[iStart]);
    const end = toIso(iDay >= 0 ? r[iDay] : r[iEnd]);
    if (!start || !end) {
      skipped.push({ row: line, reason: "Date not readable" });
      return;
    }
    out.push({ row: line, campaign, start, end, amount: Math.round(amount * 100) / 100 });
  });
  return {
    rows: out,
    skipped,
    columns: {
      campaign: headers[iCampaign],
      date: iDay >= 0 ? headers[iDay] : `${headers[iStart]} / ${headers[iEnd]}`,
      amount: headers[iAmount],
    },
  };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// "2026-12-01", "2026-12-01T00:00", "01/12/2026", "01-12-2026", "1 Dec 2026", "Dec 1, 2026" -> "2026-12-01"
export function toIso(v: string | undefined): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s); // India: day first
  if (m) return ymd(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})\s+([a-z]{3})[a-z]*,?\s+(\d{4})$/i.exec(s);
  if (m && MONTHS.includes(m[2].toLowerCase())) return ymd(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  m = /^([a-z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{4})$/i.exec(s);
  if (m && MONTHS.includes(m[1].toLowerCase())) return ymd(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  return null;
}

function ymd(y: number, m: number, d: number) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return dt.toISOString().slice(0, 10);
}
