import { useMemo, useRef, useState, type FormEvent } from "react";
import { supabase } from "../../../lib/supabase";
import { useWorkspace } from "../../../lib/workspace";
import { inr } from "../../../lib/format";
import { GST_RATES } from "../../../lib/gst";
import { rateBeforeTax, specLines, useCatalog, type CatalogItem } from "../../../lib/catalog";
import { ImagePicker, StoredImage } from "../../../components/Files";
import { Alert, Badge, Button, Card, Drawer, Empty, Field, Input, Modal, Select, Spinner, Textarea } from "../../../components/ui";
import { readFile, norm, type Sheet } from "../leads/leadImportParse";

const UNITS = ["Nos", "Pcs", "Set", "Pair", "Box", "Kg", "Gm", "Ltr", "Mtr", "Sq.ft", "Rft", "Hour", "Day", "Month", "Year", "Job"];

export default function Products() {
  const { workspace, hasModule, isAdmin, canWrite } = useWorkspace();
  const canEdit = isAdmin && canWrite;
  const { items, loaded, reload } = useCatalog(workspace.id);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<CatalogItem | "new" | null>(null);
  const [importing, setImporting] = useState(false);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return items.filter(
      (i) =>
        (showInactive || i.is_active) &&
        (!kind || i.kind === kind) &&
        (!s || [i.name, i.name_ml, i.sku, i.hsn_sac, i.category, i.description].some((v) => v?.toLowerCase().includes(s))),
    );
  }, [items, q, kind, showInactive]);

  if (!hasModule("invoicing"))
    return (
      <Card title="Products & services">
        <p className="text-sm text-slate-500">Billing is not part of your current plan. Upgrade from the Subscription page to use it.</p>
      </Card>
    );

  const inactive = items.filter((i) => !i.is_active).length;

  return (
    <>
      <Card
        title={`Products & services${loaded ? ` (${items.filter((i) => i.is_active).length})` : ""}`}
        actions={
          canEdit && (
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setImporting(true)}>Import</Button>
              <Button onClick={() => setEditing("new")}>Add product</Button>
            </div>
          )
        }
      >
        <p className="-mt-2 mb-3 text-sm text-slate-500">
          Saved once, picked on estimates and invoices. A picture here shows on the "With pictures" estimate and proposal template.
          {!canEdit && " Only owners and admins can change this list."}
        </p>
        <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
          <Input placeholder="Search by name, code, HSN/SAC or category" value={q} onChange={(e) => setQ(e.target.value)} />
          <Select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type">
            <option value="">Products and services</option>
            <option value="product">Products only</option>
            <option value="service">Services only</option>
          </Select>
          {inactive > 0 && (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
              Show {inactive} hidden
            </label>
          )}
        </div>
        {!loaded ? (
          <Spinner />
        ) : shown.length === 0 ? (
          <Empty>{items.length ? "Nothing matches." : canEdit ? "No products yet. Add one, or import a list from Excel." : "No products yet."}</Empty>
        ) : (
          <ul className="divide-y divide-slate-100">
            {shown.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-slate-50 disabled:hover:bg-transparent"
                  disabled={!canEdit}
                  onClick={() => setEditing(i)}
                >
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-md bg-slate-100 ring-1 ring-slate-200">
                    {i.image_path ? (
                      <StoredImage storageKey={i.image_path} className="h-full w-full object-contain" />
                    ) : (
                      <span className="text-[10px] font-semibold text-slate-400">{i.kind === "service" ? "SERVICE" : "NO PHOTO"}</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">{i.name}</span>
                      {i.name_ml && <span className="text-sm text-slate-500" lang="ml">{i.name_ml}</span>}
                      <Badge tone={i.kind === "service" ? "bg-indigo-50 text-indigo-700" : "bg-brand-50 text-brand-700"}>
                        {i.kind === "service" ? "Service" : "Product"}
                      </Badge>
                      {!i.is_active && <Badge>Hidden</Badge>}
                    </div>
                    <div className="truncate text-xs text-slate-500">
                      {[specLines(i.description)[0], i.sku && `Code ${i.sku}`, i.hsn_sac && `${i.kind === "service" ? "SAC" : "HSN"} ${i.hsn_sac}`, i.category]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                  <div className="shrink-0 text-right text-sm">
                    <div className="font-semibold">
                      {inr(i.rate)}
                      {i.unit && <span className="font-normal text-slate-500"> / {i.unit}</span>}
                    </div>
                    <div className="text-xs text-slate-500">
                      GST {Number(i.tax_rate)}% {i.price_includes_tax ? "included" : "extra"}
                    </div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {editing && (
        <ProductEditor
          item={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
      {importing && (
        <ImportProducts
          existing={items}
          onClose={() => setImporting(false)}
          onDone={() => {
            setImporting(false);
            reload();
          }}
        />
      )}
    </>
  );
}

type Form = {
  kind: string;
  name: string;
  name_ml: string;
  description: string;
  image_path: string | null;
  sku: string;
  category: string;
  hsn_sac: string;
  unit: string;
  rate: string;
  tax_rate: string;
  price_includes_tax: boolean;
  is_active: boolean;
};

function ProductEditor({ item, onClose, onSaved }: { item: CatalogItem | null; onClose: () => void; onSaved: () => void }) {
  const { workspace } = useWorkspace();
  const [f, setF] = useState<Form>({
    kind: item?.kind ?? "product",
    name: item?.name ?? "",
    name_ml: item?.name_ml ?? "",
    description: item?.description ?? "",
    image_path: item?.image_path ?? null,
    sku: item?.sku ?? "",
    category: item?.category ?? "",
    hsn_sac: item?.hsn_sac ?? "",
    unit: item?.unit ?? "",
    rate: item ? String(item.rate) : "",
    tax_rate: String(item?.tax_rate ?? 18),
    price_includes_tax: item?.price_includes_tax ?? false,
    is_active: item?.is_active ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF({ ...f, [k]: v });
  const blank = (s: string) => s.trim() || null;
  const before = rateBeforeTax({ rate: Number(f.rate) || 0, tax_rate: Number(f.tax_rate), price_includes_tax: f.price_includes_tax });

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (f.hsn_sac.trim() && !/^[0-9]{4,8}$/.test(f.hsn_sac.trim())) return setError("HSN/SAC is 4 to 8 digits.");
    setBusy(true);
    const row = {
      kind: f.kind,
      name: f.name.trim(),
      name_ml: blank(f.name_ml),
      description: blank(f.description),
      image_path: f.image_path,
      sku: blank(f.sku),
      category: blank(f.category),
      hsn_sac: blank(f.hsn_sac),
      unit: blank(f.unit),
      rate: Number(f.rate) || 0,
      tax_rate: Number(f.tax_rate),
      price_includes_tax: f.price_includes_tax,
      is_active: f.is_active,
    };
    const { error } = item
      ? await supabase.from("catalog_items").update(row).eq("id", item.id)
      : await supabase.from("catalog_items").insert({ ...row, workspace_id: workspace.id });
    setBusy(false);
    if (error) return setError(error.message.includes("catalog_items_sku_uq") ? "Another product already uses this code." : error.message);
    onSaved();
  }

  async function remove() {
    if (!item || !window.confirm(`Delete ${item.name}? Invoices that used it keep their lines. To keep it but stop offering it, switch off "Show in pickers" instead.`)) return;
    const { error } = await supabase.from("catalog_items").delete().eq("id", item.id);
    if (error) return setError(error.message);
    onSaved();
  }

  return (
    <Drawer title={item ? `Edit ${item.name}` : "Add product or service"} onClose={onClose}>
      <form className="space-y-4" onSubmit={save}>
        {error && <Alert>{error}</Alert>}
        <div className="flex gap-2">
          {(["product", "service"] as const).map((k) => (
            <button
              key={k}
              type="button"
              className={`rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ${f.kind === k ? "bg-brand-50 text-brand-700 ring-brand-300" : "text-slate-600 ring-slate-200"}`}
              onClick={() => set("kind", k)}
            >
              {k === "product" ? "Product" : "Service"}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Input required maxLength={200} value={f.name} onChange={(e) => set("name", e.target.value)} placeholder={f.kind === "product" ? "e.g. Ergonomic office chair" : "e.g. Social media management"} />
          </Field>
          <Field label="Name in Malayalam" hint="Optional. Printed under the name when you choose Malayalam.">
            <Input lang="ml" maxLength={200} value={f.name_ml} onChange={(e) => set("name_ml", e.target.value)} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Details" hint="One point per line, e.g. size, finish, what's included. Shown under the name on estimates.">
              <Textarea rows={3} maxLength={2000} value={f.description} onChange={(e) => set("description", e.target.value)} placeholder={"Adjustable height | Mesh back\nBlack finish"} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <ImagePicker
              workspaceId={workspace.id}
              entityType="workspace"
              entityId={item?.id ?? null}
              label="Picture"
              maxSize={900}
              value={f.image_path}
              onChange={(key) => set("image_path", key)}
            />
            <p className="mt-1 text-xs text-slate-500">A clear photo on a plain background looks best on estimates. Saved when you press Save.</p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Price (₹)">
            <Input type="number" required min="0" step="0.01" value={f.rate} onChange={(e) => set("rate", e.target.value)} />
          </Field>
          <Field label="GST rate">
            <Select value={f.tax_rate} onChange={(e) => set("tax_rate", e.target.value)}>
              {GST_RATES.map((r) => (
                <option key={r} value={String(r)}>{r}%</option>
              ))}
            </Select>
          </Field>
          <Field label="Unit">
            <Input list="product-units" maxLength={20} value={f.unit} onChange={(e) => set("unit", e.target.value)} placeholder="Nos" />
            <datalist id="product-units">
              {UNITS.map((u) => <option key={u} value={u} />)}
            </datalist>
          </Field>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={f.price_includes_tax} onChange={(e) => set("price_includes_tax", e.target.checked)} />
          <span>
            <span className="font-medium text-slate-700">Price includes GST</span>
            <span className="block text-xs text-slate-500">
              {f.price_includes_tax
                ? `Bills use ${inr(before)} before GST, so the customer pays ${inr(Number(f.rate) || 0)}.`
                : `GST is added on top: the customer pays ${inr(Math.round((Number(f.rate) || 0) * (1 + Number(f.tax_rate) / 100) * 100) / 100)}.`}
            </span>
          </span>
        </label>

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={f.kind === "service" ? "SAC code" : "HSN code"} hint="4 to 8 digits">
            <Input inputMode="numeric" maxLength={8} value={f.hsn_sac} onChange={(e) => set("hsn_sac", e.target.value.replace(/\D/g, ""))} />
          </Field>
          <Field label="Item code" hint="Optional, must be unique">
            <Input maxLength={60} value={f.sku} onChange={(e) => set("sku", e.target.value)} />
          </Field>
          <Field label="Category" hint="Optional, for reports">
            <Input maxLength={60} value={f.category} onChange={(e) => set("category", e.target.value)} placeholder="e.g. Chairs" />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={f.is_active} onChange={(e) => set("is_active", e.target.checked)} />
          <span className="font-medium text-slate-700">Show in pickers</span>
          <span className="text-xs text-slate-500">Switch off to hide it without deleting.</span>
        </label>

        <div className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-4">
          <div>{item && <Button type="button" variant="danger" onClick={remove}>Delete</Button>}</div>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
          </div>
        </div>
      </form>
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
// Import from Excel / CSV
// ---------------------------------------------------------------------------
type Col = "name" | "kind" | "description" | "hsn_sac" | "unit" | "rate" | "tax_rate" | "includes" | "sku" | "category" | "name_ml";
const COLS: [Col, string, string[]][] = [
  ["name", "Name", ["name", "product", "product_name", "item", "item_name", "service"]],
  ["kind", "Type (product or service)", ["type", "kind"]],
  ["description", "Details", ["description", "details", "specification", "specs"]],
  ["hsn_sac", "HSN/SAC", ["hsn", "sac", "hsn_sac", "hsn_code", "sac_code", "hsn_sac_code"]],
  ["unit", "Unit", ["unit", "uom"]],
  ["rate", "Price", ["price", "rate", "mrp", "selling_price", "amount"]],
  ["tax_rate", "GST %", ["gst", "gst_rate", "tax", "tax_rate", "gst_percent"]],
  ["includes", "Price includes GST (yes/no)", ["includes_gst", "price_includes_gst", "inclusive", "tax_inclusive"]],
  ["sku", "Item code", ["code", "sku", "item_code", "product_code"]],
  ["category", "Category", ["category", "group", "item_group"]],
  ["name_ml", "Malayalam name", ["malayalam", "malayalam_name", "name_ml"]],
];

function ImportProducts({ existing, onClose, onDone }: { existing: CatalogItem[]; onClose: () => void; onDone: () => void }) {
  const { workspace } = useWorkspace();
  const input = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [map, setMap] = useState<Record<Col, number>>({} as Record<Col, number>);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError("");
    try {
      const s = await readFile(file);
      if (s.rows.length > 2000) return setError("Up to 2,000 products at a time.");
      const heads = s.headers.map(norm);
      const m = {} as Record<Col, number>;
      for (const [col, , names] of COLS) m[col] = heads.findIndex((h) => names.includes(h));
      setMap(m);
      setSheet(s);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That file couldn't be read.");
    }
  }

  const rows = useMemo(() => {
    if (!sheet) return [];
    const cell = (r: string[], c: Col) => (map[c] >= 0 ? (r[map[c]] ?? "").trim() : "");
    const names = new Set(existing.map((i) => i.name.trim().toLowerCase()));
    return sheet.rows.map((r) => {
      const gst = Number(cell(r, "tax_rate").replace("%", ""));
      const kindRaw = cell(r, "kind").toLowerCase();
      const hsn = cell(r, "hsn_sac").replace(/\D/g, "");
      return {
        name: cell(r, "name"),
        kind: kindRaw.startsWith("s") ? "service" : "product",
        description: cell(r, "description") || null,
        hsn_sac: /^[0-9]{4,8}$/.test(hsn) ? hsn : null,
        unit: cell(r, "unit").slice(0, 20) || null,
        rate: Math.max(0, Number(cell(r, "rate").replace(/[₹,\s]/g, "")) || 0),
        tax_rate: GST_RATES.includes(gst) ? gst : 18,
        price_includes_tax: /^(y|yes|true|1|incl)/i.test(cell(r, "includes")),
        sku: cell(r, "sku").slice(0, 60) || null,
        category: cell(r, "category").slice(0, 60) || null,
        name_ml: cell(r, "name_ml").slice(0, 200) || null,
        exists: names.has(cell(r, "name").toLowerCase()),
      };
    });
  }, [sheet, map, existing]);
  const ok = rows.filter((r) => r.name && !r.exists);

  async function run() {
    setBusy(true);
    setError("");
    const payload = ok.map(({ exists: _e, ...r }) => ({ ...r, name: r.name.slice(0, 200), workspace_id: workspace.id }));
    for (let i = 0; i < payload.length; i += 500) {
      const { error } = await supabase.from("catalog_items").insert(payload.slice(i, i + 500));
      if (error) {
        setBusy(false);
        return setError(`${error.message.includes("catalog_items_sku_uq") ? "Two products have the same item code." : error.message} ${i ? `${i} were added before this.` : "Nothing was added."}`);
      }
    }
    setBusy(false);
    onDone();
  }

  return (
    <Modal title="Import products and services" onClose={onClose} wide>
      <div className="space-y-4">
        {error && <Alert>{error}</Alert>}
        {!sheet ? (
          <>
            <p className="text-sm text-slate-600">
              Upload an Excel (.xlsx) or CSV file with one product per row. The first row should have column names such as Name, Type, Details,
              HSN, Unit, Price, GST, Price includes GST, Code, Category. Pictures can be added afterwards.
            </p>
            <input ref={input} type="file" accept=".xlsx,.csv,.tsv,.txt" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
            <Button onClick={() => input.current?.click()}>Choose file</Button>
          </>
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              {COLS.map(([col, label]) => (
                <Field key={col} label={label}>
                  <Select value={String(map[col])} onChange={(e) => setMap({ ...map, [col]: Number(e.target.value) })}>
                    <option value="-1">— Not in the file —</option>
                    {sheet.headers.map((h, i) => (
                      <option key={i} value={i}>{h}</option>
                    ))}
                  </Select>
                </Field>
              ))}
            </div>
            {map.name < 0 ? (
              <Alert tone="warning">Choose which column has the product name.</Alert>
            ) : (
              <Alert tone="info">
                {ok.length} to add.
                {rows.some((r) => r.exists) && ` ${rows.filter((r) => r.exists).length} skipped because a product with that name is already in the list.`}
                {rows.some((r) => !r.name) && ` ${rows.filter((r) => !r.name).length} rows without a name skipped.`}
              </Alert>
            )}
            {ok.length > 0 && map.name >= 0 && (
              <div className="max-h-56 overflow-auto rounded-md ring-1 ring-slate-200">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-left text-slate-500">
                    <tr><th className="p-2">Name</th><th className="p-2">Type</th><th className="p-2">HSN/SAC</th><th className="p-2 text-right">Price</th><th className="p-2 text-right">GST</th></tr>
                  </thead>
                  <tbody>
                    {ok.slice(0, 50).map((r, i) => (
                      <tr key={i} className="border-t border-slate-100">
                        <td className="p-2">{r.name}</td>
                        <td className="p-2 capitalize">{r.kind}</td>
                        <td className="p-2">{r.hsn_sac ?? "—"}</td>
                        <td className="p-2 text-right">{inr(r.rate)}{r.price_includes_tax ? " incl." : ""}</td>
                        <td className="p-2 text-right">{r.tax_rate}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setSheet(null)}>Choose another file</Button>
              <Button disabled={busy || !ok.length || map.name < 0} onClick={run}>{busy ? "Adding…" : `Add ${ok.length}`}</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
