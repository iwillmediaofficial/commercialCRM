import { useEffect, useState } from "react";
import { Link } from "react-router";
import { supabase } from "../../../lib/supabase";
import { useWorkspace } from "../../../lib/workspace";
import type { Person } from "../../../lib/members";
import { Icon } from "../../../components/icons";
import { Alert, Button, Field, Input, Modal, Select } from "../../../components/ui";
import { LINKS, authorName, notifyChanged, type LinkType, type NoteAck, type TeamNote } from "./notes";

export type PickedLink = { type: LinkType; id: string; label: string };

// Chip on a note that opens the linked lead, client or task.
export function LinkChip({ note }: { note: TeamNote }) {
  const { workspace } = useWorkspace();
  if (!note.link_type || !note.link_id) return null;
  const l = LINKS[note.link_type as LinkType];
  if (!l) return null;
  return (
    <Link
      to={`/w/${workspace.slug}/${l.path}?open=${note.link_id}`}
      className="mt-2.5 inline-flex max-w-full items-center gap-1.5 self-start rounded-full bg-white/80 px-2.5 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-900/10 hover:bg-white hover:text-brand-700"
      title={`Open ${l.label.toLowerCase()}`}
    >
      <Icon name={note.link_type === "lead" ? "leads" : note.link_type === "client" ? "clients" : "work"} className="h-3.5 w-3.5 shrink-0" />
      <span className="shrink-0 text-slate-500">{l.label}:</span>
      <span className="truncate">{note.link_label}</span>
    </Link>
  );
}

// Search the company's leads, clients and tasks to link one to a note.
export function LinkPicker({ value, onChange }: { value: PickedLink | null; onChange: (v: PickedLink | null) => void }) {
  const { workspace, hasModule } = useWorkspace();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PickedLink[]>([]);
  const [open, setOpen] = useState(false);
  const hasLeads = hasModule("leads");
  const hasWork = hasModule("work");

  useEffect(() => {
    const words = q.trim();
    if (words.length < 2) {
      setResults([]);
      return;
    }
    const clean = words.replace(/[%_,()"\\]/g, " ");
    const like = `%${clean}%`;
    const quoted = `"%${clean}%"`;
    let stale = false;
    const t = window.setTimeout(async () => {
      const ws = workspace.id;
      const [leads, clients, work] = await Promise.all([
        hasLeads
          ? supabase.from("leads").select("id, name, company").eq("workspace_id", ws).or(`name.ilike.${quoted},company.ilike.${quoted},phone.ilike.${quoted}`).order("created_at", { ascending: false }).limit(5)
          : Promise.resolve({ data: [] as { id: string; name: string; company: string | null }[] }),
        supabase.from("clients").select("id, company_name").eq("workspace_id", ws).ilike("company_name", like).limit(5),
        hasWork
          ? supabase.from("work_items").select("id, title").eq("workspace_id", ws).ilike("title", like).order("created_at", { ascending: false }).limit(5)
          : Promise.resolve({ data: [] as { id: string; title: string }[] }),
      ]);
      if (stale) return;
      setResults([
        ...(leads.data ?? []).map((l) => ({ type: "lead" as const, id: l.id, label: [l.name, l.company].filter(Boolean).join(" · ") })),
        ...(clients.data ?? []).map((c) => ({ type: "client" as const, id: c.id, label: c.company_name })),
        ...(work.data ?? []).map((w) => ({ type: "work_item" as const, id: w.id, label: w.title })),
      ]);
    }, 250);
    return () => {
      stale = true;
      window.clearTimeout(t);
    };
  }, [q, workspace.id, hasLeads, hasWork]);

  if (value) {
    return (
      <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm ring-1 ring-slate-200">
        <span className="shrink-0 text-slate-500">{LINKS[value.type].label}:</span>
        <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{value.label}</span>
        <button type="button" onClick={() => onChange(null)} className="shrink-0 text-xs font-semibold text-slate-500 hover:text-red-600">
          Remove
        </button>
      </div>
    );
  }
  return (
    <div className="relative">
      <Input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        placeholder="Search a lead, client or task (optional)"
      />
      {open && q.trim().length >= 2 && (
        <ul className="absolute left-0 z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg bg-white py-1 shadow-lg ring-1 ring-slate-200">
          {results.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">Nothing found.</li>}
          {results.map((r) => (
            <li key={`${r.type}:${r.id}`}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(r);
                  setQ("");
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-brand-50"
              >
                <span className="w-12 shrink-0 text-[11px] font-semibold text-slate-500 uppercase">{LINKS[r.type].label}</span>
                <span className="truncate text-slate-800">{r.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Announcement footer: "Got it" for the team, and who has read it for the writer and admins.
export function AnnouncementBar({
  note,
  acks,
  people,
  me,
  isAdmin,
  canWrite,
}: {
  note: TeamNote;
  acks: NoteAck[];
  people: Person[];
  me: string | null;
  isAdmin: boolean;
  canWrite: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [show, setShow] = useState(false);
  if (note.kind !== "announcement") return null;
  const team = people.filter((p) => p.is_active && p.user_id !== note.author_id);
  const read = new Set(acks.map((a) => a.user_id));
  const mineDone = !!me && (read.has(me) || me === note.author_id);
  const canSee = isAdmin || me === note.author_id;
  const readCount = team.filter((p) => read.has(p.user_id)).length;
  const waiting = team.filter((p) => !read.has(p.user_id));

  async function gotIt() {
    if (!me) return;
    setBusy(true);
    setError("");
    const { error } = await supabase.from("team_note_acks").insert({ note_id: note.id, workspace_id: note.workspace_id, user_id: me });
    setBusy(false);
    if (error && !error.message.includes("duplicate")) setError(error.message);
    else notifyChanged();
  }

  return (
    <div className="mt-2.5 space-y-2">
      {!mineDone && canWrite && !note.done_at && (
        <Button onClick={gotIt} disabled={busy} className="w-full py-1.5">
          <Icon name="check" className="h-4 w-4" /> {busy ? "Saving…" : "Got it"}
        </Button>
      )}
      {mineDone && me !== note.author_id && (
        <p className="flex items-center gap-1 text-xs font-semibold text-emerald-700">
          <Icon name="check" className="h-3.5 w-3.5" /> You've read this
        </p>
      )}
      {canSee && team.length > 0 && (
        <div className="text-xs text-slate-600">
          <button type="button" onClick={() => setShow(!show)} className="font-semibold hover:underline">
            Read by {readCount} of {team.length}
          </button>
          {show && (
            <div className="mt-1.5 space-y-1 rounded-lg bg-white/70 p-2">
              {waiting.length > 0 && (
                <p>
                  <span className="font-semibold text-amber-700">Not yet:</span> {waiting.map((p) => p.full_name).join(", ")}
                </p>
              )}
              {readCount > 0 && (
                <p>
                  <span className="font-semibold text-emerald-700">Read:</span>{" "}
                  {team.filter((p) => read.has(p.user_id)).map((p) => p.full_name).join(", ")}
                </p>
              )}
            </div>
          )}
        </div>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}

// Turn a note into a Work board task, assigned to someone, and link it back.
export function TurnIntoTask({
  note,
  people,
  me,
  isAdmin,
  onClose,
}: {
  note: TeamNote;
  people: Person[];
  me: string | null;
  isAdmin: boolean;
  onClose: () => void;
}) {
  const { workspace } = useWorkspace();
  const firstLine = note.body.split("\n").find((l) => l.trim()) ?? note.body;
  const [title, setTitle] = useState(firstLine.trim().slice(0, 120));
  const team = people.filter((p) => p.is_active).sort((a, b) => a.full_name.localeCompare(b.full_name));
  const firstMention = note.mentions.find((id) => team.some((p) => p.user_id === id));
  const [who, setWho] = useState<string>(isAdmin ? (firstMention ?? "") : (me ?? ""));
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!title.trim()) return setError("Give the task a title.");
    setBusy(true);
    setError("");
    const fail = (m: string) => {
      setBusy(false);
      setError(m);
    };
    const { data, error } = await supabase
      .from("work_items")
      .insert({
        workspace_id: workspace.id,
        title: title.trim(),
        description: `${note.body}\n\nFrom a Team board note by ${authorName(people, note.author_id)}.`,
        due_date: due || null,
        created_by: me,
      })
      .select("id")
      .single();
    if (error) return fail(error.message);
    const assignee = isAdmin ? who : me;
    if (assignee) {
      const { error } = await supabase
        .from("work_item_assignees")
        .insert({ work_item_id: data.id, user_id: assignee, workspace_id: workspace.id, assigned_by: me });
      if (error) return fail(error.message);
    }
    // Link the note to the task when it has no link yet and that's allowed (writer or admin),
    // and leave a reply for everyone.
    if (!note.link_type && (isAdmin || note.author_id === me)) {
      await supabase.from("team_notes").update({ link_type: "work_item", link_id: data.id }).eq("id", note.id);
    }
    await supabase.from("team_note_replies").insert({
      workspace_id: workspace.id,
      note_id: note.id,
      author_id: me,
      body: `Turned into a task: ${title.trim()}${assignee ? ` (for ${authorName(people, assignee)})` : ""}`,
    });
    notifyChanged();
    onClose();
  }

  return (
    <Modal title="Turn into a task" onClose={onClose}>
      <div className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Task title">
          <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </Field>
        {isAdmin ? (
          <Field label="Assign to">
            <Select value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">No one yet</option>
              {team.map((p) => (
                <option key={p.user_id} value={p.user_id}>
                  {p.full_name}
                  {p.user_id === me ? " (you)" : ""}
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <p className="text-sm text-slate-600">The task will be assigned to you.</p>
        )}
        <Field label="Due date (optional)">
          <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        <p className="text-xs text-slate-500">The note's text goes into the task description, and a reply on the note says it became a task. A note with no link yet gets linked to the new task.</p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy}>{busy ? "Creating…" : "Create task"}</Button>
        </div>
      </div>
    </Modal>
  );
}
