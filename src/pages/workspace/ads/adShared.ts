// Shared bits for the ad campaigns, ad spend and the ad spend vs leads report.
import { useCallback, useEffect, useState } from "react";
import { supabase, type Tables } from "../../../lib/supabase";

export type Campaign = Tables<"ad_campaigns">;

export const PLATFORMS: [string, string][] = [
  ["meta", "Meta (Facebook & Instagram)"],
  ["google", "Google"],
  ["other", "Other"],
];
export const PLATFORM_SHORT: Record<string, string> = { meta: "Meta", google: "Google", other: "Other" };

// Campaign names are readable by every member (the Campaign field on a lead).
export function useAdCampaigns(workspaceId: string) {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loaded, setLoaded] = useState(false);
  const reload = useCallback(async () => {
    const { data } = await supabase.from("ad_campaigns").select("*").eq("workspace_id", workspaceId).order("name");
    setCampaigns(data ?? []);
    setLoaded(true);
  }, [workspaceId]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { campaigns, loaded, reload };
}

// "2026-11" -> "Nov 2026"
export function monthLabel(m: string, short = false) {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString("en-IN", { month: short ? "short" : "long", year: "numeric", timeZone: "UTC" });
}

export function todayIst() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

// "2026-11-05" -> first and last day of that month
export function monthBounds(iso: string): [string, string] {
  const [y, m] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return [`${y}-${mm}-01`, `${y}-${mm}-${String(last).padStart(2, "0")}`];
}

export function addMonthsIso(iso: string, n: number) {
  const [y, m] = iso.split("-").map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}-01`;
}

// Financial year (April to March) that contains this date: "2026-04-01".
export function fyStartOf(iso: string) {
  const [y, m] = iso.split("-").map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
}

// After a new lead link, form or import is made: point it to a campaign.
// value: "" = decide later, "none" = Not from ads, else a campaign id.
export async function setSourceCampaign(workspaceId: string, kind: "link" | "form" | "import", originId: string, value: string) {
  if (!value) return null;
  const { error } = await supabase.rpc("set_ad_lead_route", {
    p_workspace_id: workspaceId,
    p_kind: kind,
    p_origin_id: originId,
    p_tab: "",
    p_campaign_id: value === "none" ? null : value,
    p_clear: false,
  });
  return error?.message ?? null;
}
