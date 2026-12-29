import { useCallback, useEffect, useState } from "react";
import { supabase, type Tables } from "./supabase";

export type CatalogItem = Tables<"catalog_items">;

// The rate before GST for a product whose price includes GST.
export function rateBeforeTax(item: Pick<CatalogItem, "rate" | "tax_rate" | "price_includes_tax">) {
  const rate = Number(item.rate) || 0;
  if (!item.price_includes_tax) return rate;
  return Math.round((rate / (1 + (Number(item.tax_rate) || 0) / 100)) * 100) / 100;
}

// The first line of the description is the short spec shown under the name.
export function specLines(description: string | null | undefined) {
  return (description ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
}

// All products and services of the company, sorted by name.
export function useCatalog(workspaceId: string, opts: { activeOnly?: boolean } = {}) {
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const activeOnly = !!opts.activeOnly;
  useEffect(() => {
    let live = true;
    let q = supabase.from("catalog_items").select("*").eq("workspace_id", workspaceId);
    if (activeOnly) q = q.eq("is_active", true);
    q.order("name").limit(5000).then(({ data }) => {
      if (!live) return;
      setItems(data ?? []);
      setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [workspaceId, activeOnly, version]);
  return { items, loaded, reload };
}
