import { useCallback, useEffect, useState } from "react";
import { supabase, type Tables } from "./supabase";

export type Branch = Tables<"branches">;

export function useBranches(workspaceId: string) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let live = true;
    supabase
      .from("branches")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("is_default", { ascending: false })
      .order("name")
      .then(({ data }) => {
        if (!live) return;
        setBranches(data ?? []);
        setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, [workspaceId, version]);
  return { branches, loaded, reload };
}
