import { useState, type FormEvent } from "react";
import { supabase } from "../../../lib/supabase";
import { useBranches, type Branch } from "../../../lib/branches";
import { stateName, useGstStates, validGstin } from "../../../lib/gst";
import { Alert, Badge, Button, Card, Field, Input, Modal, Select, Textarea } from "../../../components/ui";

// Branches: own address, GSTIN and number series. People are put in a branch on the Team page.
export default function BranchesEditor({ workspaceId, readOnly, onChange, pro }: { workspaceId: string; readOnly: boolean; onChange: () => void; pro: boolean }) {
  const { branches, loaded, reload } = useBranches(workspaceId);
  const states = useGstStates();
  const [editing, setEditing] = useState<Branch | "new" | null>(null);

  return (
    <Card title="Branches" actions={!readOnly && (pro || branches.length === 0) && <Button variant="secondary" onClick={() => setEditing("new")}>Add branch</Button>}>
      <p className="-mt-2 mb-3 text-sm text-slate-500">
        For companies with more than one shop or office. Each branch can have its own address, GSTIN and invoice numbers, and reports can be
        filtered by branch. Leave this empty if you have one location.
        {!pro && " More than one branch is part of the Pro Agency and Enterprise plans."}
      </p>
      {loaded && branches.length === 0 ? (
        <p className="text-sm text-slate-500">No branches yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {branches.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{b.name}</span>
                  <span className="font-mono text-xs text-slate-500">{b.code}</span>
                  {b.is_default && <Badge tone="bg-brand-50 text-brand-700">Main</Badge>}
                  {!b.is_active && <Badge>Closed</Badge>}
                </div>
                <div className="text-xs text-slate-500">
                  {[b.city, stateName(states, b.state_code), b.gstin && `GSTIN ${b.gstin}`].filter(Boolean).join(" · ")}
                </div>
              </div>
              {!readOnly && <Button variant="secondary" onClick={() => setEditing(b)}>Edit</Button>}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <BranchModal
          workspaceId={workspaceId}
          branch={editing === "new" ? null : editing}
          taken={branches.filter((b) => editing === "new" || b.id !== editing.id).map((b) => b.code)}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
            onChange();
          }}
        />
      )}
    </Card>
  );
}

function BranchModal({ workspaceId, branch, taken, onClose, onSaved }: { workspaceId: string; branch: Branch | null; taken: string[]; onClose: () => void; onSaved: () => void }) {
  const states = useGstStates();
  const [f, setF] = useState({
    name: branch?.name ?? "",
    code: branch?.code ?? "",
    address: branch?.address ?? "",
    city: branch?.city ?? "",
    state_code: branch?.state_code ?? "",
    postal_code: branch?.postal_code ?? "",
    phone: branch?.phone ?? "",
    gstin: branch?.gstin ?? "",
    is_default: branch?.is_default ?? false,
    is_active: branch?.is_active ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f, v: string | boolean) => setF({ ...f, [k]: v });

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    const code = f.code.trim().toUpperCase();
    const gstin = f.gstin.trim().toUpperCase();
    if (!/^[A-Z0-9]{1,6}$/.test(code)) return setError("Code is 1 to 6 letters or numbers, e.g. KOC.");
    if (taken.includes(code)) return setError("Another branch already uses this code.");
    if (gstin && !validGstin(gstin)) return setError("That GSTIN doesn't look right. It has 15 characters, e.g. 32AAAAA0000A1Z5.");
    if (f.postal_code.trim() && !/^[0-9]{6}$/.test(f.postal_code.trim())) return setError("PIN code is 6 digits.");
    setBusy(true);
    const row = {
      name: f.name.trim(),
      code,
      address: f.address.trim() || null,
      city: f.city.trim() || null,
      state_code: f.state_code || null,
      postal_code: f.postal_code.trim() || null,
      phone: f.phone.trim() || null,
      gstin: gstin || null,
      is_default: f.is_default,
      is_active: f.is_active,
    };
    const { error } = branch
      ? await supabase.from("branches").update(row).eq("id", branch.id)
      : await supabase.from("branches").insert({ ...row, workspace_id: workspaceId });
    setBusy(false);
    if (error) return setError(error.message);
    onSaved();
  }

  return (
    <Modal title={branch ? `Edit ${branch.name}` : "Add branch"} onClose={onClose}>
      <form className="space-y-3" onSubmit={save}>
        {error && <Alert>{error}</Alert>}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Field label="Branch name">
              <Input required maxLength={80} value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Kochi showroom" />
            </Field>
          </div>
          <Field label="Short code" hint="Used in numbers">
            <Input required maxLength={6} value={f.code} onChange={(e) => set("code", e.target.value.toUpperCase())} placeholder="KOC" />
          </Field>
        </div>
        <Field label="Address">
          <Textarea rows={2} value={f.address} onChange={(e) => set("address", e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="City / town">
            <Input value={f.city} onChange={(e) => set("city", e.target.value)} />
          </Field>
          <Field label="PIN code">
            <Input inputMode="numeric" maxLength={6} value={f.postal_code} onChange={(e) => set("postal_code", e.target.value.replace(/\D/g, ""))} />
          </Field>
          <Field label="State">
            <Select value={f.state_code} onChange={(e) => set("state_code", e.target.value)}>
              <option value="">Same as company</option>
              {states.map((s) => (
                <option key={s.code} value={s.code}>{s.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Phone">
            <Input type="tel" value={f.phone} onChange={(e) => set("phone", e.target.value)} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="GSTIN" hint="Only if this branch has its own GST registration. Otherwise the company GSTIN is used.">
              <Input maxLength={15} value={f.gstin} onChange={(e) => set("gstin", e.target.value.toUpperCase())} />
            </Field>
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={f.is_default} disabled={!f.is_active} onChange={(e) => set("is_default", e.target.checked)} />
          Main branch (used when a person has no branch)
        </label>
        {branch && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!f.is_active} onChange={(e) => set("is_active", !e.target.checked)} />
            Closed (kept for old records, not offered for new ones)
          </label>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
        </div>
      </form>
    </Modal>
  );
}
