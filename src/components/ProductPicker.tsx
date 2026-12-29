import { useMemo, useState } from "react";
import { inr } from "../lib/format";
import { specLines, useCatalog, type CatalogItem } from "../lib/catalog";
import { useWorkspace } from "../lib/workspace";
import { StoredImage } from "./Files";
import { Button, Empty, Input, Modal } from "./ui";

// Pick one or more products/services to add as lines (estimates, invoices...).
export function ProductPicker({ onPick, onClose }: { onPick: (items: CatalogItem[]) => void; onClose: () => void }) {
  const { workspace } = useWorkspace();
  const { items, loaded } = useCatalog(workspace.id, { activeOnly: true });
  const [q, setQ] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return items.filter((i) => !s || [i.name, i.name_ml, i.sku, i.hsn_sac, i.category].some((v) => v?.toLowerCase().includes(s)));
  }, [items, q]);
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  return (
    <Modal title="Add from products & services" onClose={onClose} wide>
      <Input autoFocus placeholder="Search by name, code or HSN/SAC" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="mt-3 max-h-[55vh] overflow-y-auto">
        {loaded && shown.length === 0 ? (
          <Empty>{items.length ? "Nothing matches." : "No products yet. Add them on the Products & services page."}</Empty>
        ) : (
          <ul className="divide-y divide-slate-100">
            {shown.map((i) => (
              <li key={i.id}>
                <label className="flex cursor-pointer items-center gap-3 py-2 hover:bg-slate-50">
                  <input type="checkbox" checked={chosen.includes(i.id)} onChange={() => toggle(i.id)} />
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded bg-slate-100">
                    {i.image_path && <StoredImage storageKey={i.image_path} className="h-full w-full object-contain" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{i.name}</div>
                    <div className="truncate text-xs text-slate-500">{[specLines(i.description)[0], i.hsn_sac && `HSN/SAC ${i.hsn_sac}`].filter(Boolean).join(" · ")}</div>
                  </div>
                  <div className="shrink-0 text-right text-sm">
                    {inr(i.rate)}
                    <div className="text-xs text-slate-500">GST {Number(i.tax_rate)}%{i.price_includes_tax ? " incl." : ""}</div>
                  </div>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button disabled={!chosen.length} onClick={() => onPick(chosen.map((id) => items.find((i) => i.id === id)!).filter(Boolean))}>
          Add {chosen.length || ""} {chosen.length === 1 ? "line" : "lines"}
        </Button>
      </div>
    </Modal>
  );
}
