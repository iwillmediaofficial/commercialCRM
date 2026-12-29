import { useEffect, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { useWorkspace } from "../../../lib/workspace";
import type { Json } from "../../../lib/database.types";
import { date, inr } from "../../../lib/format";
import { Button, Input, Select, Textarea } from "../../../components/ui";

export type Section = { title: string; body: string };

export function readSections(json: Json | null | undefined): Section[] {
  if (!Array.isArray(json)) return [];
  return (json as unknown[])
    .filter((s): s is { title?: unknown; body?: unknown } => !!s && typeof s === "object" && !Array.isArray(s))
    .map((s) => ({ title: typeof s.title === "string" ? s.title : "", body: typeof s.body === "string" ? s.body : "" }));
}

export const PLACEHOLDERS: [string, string][] = [
  ["{client}", "Customer name"],
  ["{contact}", "Contact person"],
  ["{company}", "Your company"],
  ["{salesperson}", "Salesperson"],
  ["{date}", "Date"],
  ["{valid_until}", "Valid until"],
  ["{total}", "Total"],
  ["{number}", "Proposal number"],
];

export type PlaceholderValues = {
  client?: string | null;
  contact?: string | null;
  company?: string | null;
  salesperson?: string | null;
  date?: string | null;
  valid_until?: string | null;
  total?: number | string | null;
  number?: string | null;
};

export function fillPlaceholders(text: string, v: PlaceholderValues) {
  const map: Record<string, string> = {
    client: v.client ?? "",
    contact: v.contact || v.client || "",
    company: v.company ?? "",
    salesperson: v.salesperson ?? "",
    date: v.date ? date(v.date) : "",
    valid_until: v.valid_until ? date(v.valid_until) : "",
    total: v.total != null && v.total !== "" ? inr(v.total) : "",
    number: v.number ?? "",
  };
  return text.replace(/\{(client|contact|company|salesperson|date|valid_until|total|number)\}/g, (_, k: string) => map[k]);
}

export const STARTER_SECTIONS: Section[] = [
  { title: "Introduction", body: "Dear {contact},\n\nThank you for the opportunity. This proposal sets out what {company} will deliver for {client}." },
  { title: "Scope of work", body: "" },
  { title: "Timeline", body: "" },
  { title: "Why choose us", body: "" },
];

type Template = { id: string; name: string; sections: Json; terms: string | null };

// Sections of a proposal, with saved templates (admins save and delete them).
export function SectionsEditor({ sections, onChange, onTerms }: { sections: Section[]; onChange: (s: Section[]) => void; onTerms: (t: string) => void }) {
  const { workspace, isAdmin, canWrite } = useWorkspace();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [msg, setMsg] = useState("");
  const [pick, setPick] = useState("");

  async function loadTemplates() {
    const { data } = await supabase.from("proposal_templates").select("id, name, sections, terms").eq("workspace_id", workspace.id).order("name");
    setTemplates(data ?? []);
  }
  useEffect(() => {
    loadTemplates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.id]);

  const setAt = (i: number, patch: Partial<Section>) => onChange(sections.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i: number, by: number) => {
    const to = i + by;
    if (to < 0 || to >= sections.length) return;
    const c = [...sections];
    [c[i], c[to]] = [c[to], c[i]];
    onChange(c);
  };

  function applyTemplate(id: string) {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    onChange(readSections(t.sections));
    if (t.terms) onTerms(t.terms);
    setMsg(`Filled from "${t.name}".`);
    setPick("");
  }

  const [tplName, setTplName] = useState("");
  async function saveAs() {
    const name = tplName.trim();
    if (!name) return setMsg("Type a name for the template first.");
    const clean = sections.filter((s) => s.title.trim() || s.body.trim());
    const existing = templates.find((t) => t.name.toLowerCase() === name.toLowerCase());
    const res = existing
      ? await supabase.from("proposal_templates").update({ sections: clean as unknown as Json }).eq("id", existing.id)
      : await supabase.from("proposal_templates").insert({ workspace_id: workspace.id, name, sections: clean as unknown as Json });
    if (res.error) return setMsg(res.error.message);
    setMsg(existing ? `Template "${name}" updated.` : `Saved as template "${name}".`);
    setTplName("");
    loadTemplates();
  }
  async function removeTemplate(id: string) {
    const { error } = await supabase.from("proposal_templates").delete().eq("id", id);
    if (error) return setMsg(error.message);
    setPick("");
    loadTemplates();
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-medium text-slate-700">Proposal sections</div>
        {templates.length > 0 && (
          <div className="flex items-center gap-2">
            <Select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Template">
              <option value="">Use a saved template…</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </Select>
            {pick && <Button type="button" variant="secondary" onClick={() => applyTemplate(pick)}>Use</Button>}
            {pick && isAdmin && canWrite && (
              <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => removeTemplate(pick)}>Delete template</button>
            )}
          </div>
        )}
      </div>
      <p className="mb-2 text-xs text-slate-500">
        These print before the price list. You can use {PLACEHOLDERS.map(([k]) => k).join(", ")}; they are filled in on the printed copy and the customer link.
      </p>
      <div className="space-y-3">
        {sections.map((s, i) => (
          <div key={i} className="rounded-md bg-slate-50 p-3 ring-1 ring-slate-200">
            <div className="mb-2 flex items-center gap-2">
              <Input value={s.title} maxLength={120} placeholder="Heading, e.g. Scope of work" onChange={(e) => setAt(i, { title: e.target.value })} />
              <button type="button" className="text-slate-500 hover:text-slate-800" title="Move up" onClick={() => move(i, -1)}>↑</button>
              <button type="button" className="text-slate-500 hover:text-slate-800" title="Move down" onClick={() => move(i, 1)}>↓</button>
              <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => onChange(sections.filter((_, j) => j !== i))}>Remove</button>
            </div>
            <Textarea rows={4} value={s.body} maxLength={8000} onChange={(e) => setAt(i, { body: e.target.value })} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" onClick={() => onChange([...sections, { title: "", body: "" }])}>+ Add section</Button>
        {sections.length === 0 && <Button type="button" variant="secondary" onClick={() => onChange(STARTER_SECTIONS)}>Start with the standard sections</Button>}
        {isAdmin && canWrite && sections.some((s) => s.title.trim() || s.body.trim()) && (
          <span className="ml-auto flex items-center gap-2">
            <Input value={tplName} maxLength={120} placeholder="Template name" onChange={(e) => setTplName(e.target.value)} />
            <Button type="button" variant="secondary" onClick={saveAs}>Save as template</Button>
          </span>
        )}
      </div>
      {msg && <p className="mt-1 text-xs text-slate-600">{msg}</p>}
    </div>
  );
}

// Sections as printed (placeholders filled).
export function SectionsView({ sections, values }: { sections: Section[]; values: PlaceholderValues }) {
  const shown = sections.filter((s) => s.title.trim() || s.body.trim());
  if (!shown.length) return null;
  return (
    <div className="mt-4 space-y-4">
      {shown.map((s, i) => (
        <section key={i} style={{ breakInside: "avoid-page" }}>
          {s.title.trim() && <h3 className="mb-1 border-b border-slate-200 pb-1 text-base font-semibold text-brand-700">{fillPlaceholders(s.title, values)}</h3>}
          {s.body.trim() && <div className="whitespace-pre-line">{fillPlaceholders(s.body, values)}</div>}
        </section>
      ))}
    </div>
  );
}
