import { useEffect, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { useBranches } from "../../../lib/branches";
import { Alert, Button, Input } from "../../../components/ui";

// The next invoice number (per branch when branches number separately), with a way to change it.
export default function NextNumbers({ workspaceId, version, canEdit, dirty }: { workspaceId: string; version: number; canEdit: boolean; dirty: boolean }) {
  const { branches, reload } = useBranches(workspaceId);
  const [byBranch, setByBranch] = useState(false);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    reload();
  }, [version, reload]);

  useEffect(() => {
    let live = true;
    (async () => {
      const { data: s } = await supabase.from("workspace_settings").select("number_by_branch").eq("workspace_id", workspaceId).maybeSingle();
      const per = !!s?.number_by_branch && branches.some((b) => b.is_active);
      const keys = per ? branches.filter((b) => b.is_active).map((b) => b.id) : [""];
      const out: Record<string, string> = {};
      await Promise.all(
        keys.map(async (k) => {
          const { data } = await supabase.rpc("preview_document_number", { p_ws: workspaceId, p_type: "invoice", p_branch: k || null });
          out[k] = data ?? "";
        }),
      );
      if (!live) return;
      setByBranch(per);
      setPreviews(out);
    })();
    return () => {
      live = false;
    };
  }, [workspaceId, branches, version, tick]);

  async function save(key: string) {
    setError("");
    const next = Number(value);
    if (!Number.isInteger(next) || next < 1) return setError("Enter a whole number, 1 or more.");
    setBusy(true);
    const { error } = await supabase.rpc("set_next_document_number", { p_ws: workspaceId, p_type: "invoice", p_branch: key || null, p_next: next });
    setBusy(false);
    if (error) return setError(error.message);
    setEditing(null);
    setTick((t) => t + 1);
  }

  const rows = Object.entries(previews);
  return (
    <div className="rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200">
      <div className="mb-2 text-sm font-medium text-slate-700">Next invoice number</div>
      {dirty && <p className="mb-2 text-xs text-amber-700">Save settings to see the numbers with your changes.</p>}
      {error && <div className="mb-2"><Alert>{error}</Alert></div>}
      <ul className="space-y-1.5">
        {rows.map(([key, preview]) => {
          const branch = branches.find((b) => b.id === key);
          return (
            <li key={key || "all"} className="flex flex-wrap items-center gap-2 text-sm">
              {byBranch && <span className="w-32 truncate text-slate-500">{branch?.name}</span>}
              <span className="font-mono font-semibold">{preview}</span>
              {canEdit && editing !== key && (
                <button
                  type="button"
                  className="text-xs text-brand-700 hover:underline"
                  onClick={() => {
                    setEditing(key);
                    setValue(String(Number(preview.match(/(\d+)$/)?.[1] ?? 1)));
                  }}
                >
                  Change
                </button>
              )}
              {editing === key && (
                <span className="flex items-center gap-2">
                  <Input type="number" min="1" className="w-28" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Next number" />
                  <Button type="button" disabled={busy} onClick={() => save(key)}>{busy ? "Saving…" : "Set"}</Button>
                  <Button type="button" variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-slate-500">Drafts get their number when they are sent. A number already used can't be given again.</p>
    </div>
  );
}
