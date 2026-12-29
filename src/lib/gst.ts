import { useEffect, useState } from "react";
import { supabase } from "./supabase";

// GST rates the products list allows (the database checks the same list).
export const GST_RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];

export const GST_STATUS: [string, string, string][] = [
  ["regular", "Regular (GST registered)", "Tax invoices with CGST + SGST or IGST."],
  ["composition", "Composition scheme", "Bills of supply, no GST charged to customers."],
  ["unregistered", "Not registered", "Bills without GST."],
];

export type GstState = { code: string; name: string };

let cache: GstState[] | null = null;
let pending: Promise<GstState[]> | null = null;

// The GST state list (code 32 = Kerala). Loaded once per visit.
export function useGstStates() {
  const [states, setStates] = useState<GstState[]>(cache ?? []);
  useEffect(() => {
    if (cache) return;
    pending ??= Promise.resolve(supabase.rpc("gst_states")).then(({ data }) => (cache = (data ?? []) as GstState[]));
    let live = true;
    pending.then((s) => live && setStates(s));
    return () => {
      live = false;
    };
  }, []);
  return states;
}

export function stateName(states: GstState[], code: string | null | undefined) {
  return states.find((s) => s.code === code)?.name ?? "";
}

// 26-27 for any date from 1 Apr 2026 to 31 Mar 2027 (Indian financial year).
export function fyLabel(iso: string) {
  const [y, m] = iso.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${String(start % 100).padStart(2, "0")}-${String((start + 1) % 100).padStart(2, "0")}`;
}

// GSTIN: 2-digit state code + PAN + entity number + Z + check character.
export function validGstin(v: string) {
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v);
}
