import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { supabase, type Tables } from "../../../lib/supabase";
import { useAuth } from "../../../lib/auth";
import { useWorkspace } from "../../../lib/workspace";
import { useLiveTable } from "../../../lib/realtime";
import { nameOf, type Person } from "../../../lib/members";
import { Avatar } from "../../../components/AppShell";
import { Icon } from "../../../components/icons";
import { Alert, Button, Modal, Textarea } from "../../../components/ui";

export type TeamNote = Tables<"team_notes">;
export type NoteColor = "yellow" | "green" | "blue" | "pink" | "orange";
export type NoteKind = "remark" | "idea" | "update" | "shoutout" | "announcement";

export const MAX_NOTE = 500;
// Done notes stay on the board (faded) for this long, then only show under Done.
export const DONE_DAYS = 7;

export const COLORS: Record<NoteColor, { card: string; swatch: string; label: string }> = {
  yellow: { card: "bg-amber-50 ring-amber-200", swatch: "bg-amber-200", label: "Yellow" },
  green: { card: "bg-emerald-50 ring-emerald-200", swatch: "bg-emerald-200", label: "Green" },
  blue: { card: "bg-sky-50 ring-sky-200", swatch: "bg-sky-200", label: "Blue" },
  pink: { card: "bg-pink-50 ring-pink-200", swatch: "bg-pink-200", label: "Pink" },
  orange: { card: "bg-orange-50 ring-orange-200", swatch: "bg-orange-200", label: "Orange" },
};

export const KINDS: Record<NoteKind, { label: string; tone: string }> = {
  remark: { label: "Remark", tone: "bg-slate-900/5 text-slate-700" },
  idea: { label: "Idea", tone: "bg-violet-100 text-violet-700" },
  update: { label: "Update", tone: "bg-sky-100 text-sky-700" },
  shoutout: { label: "Shout-out", tone: "bg-amber-100 text-amber-800" },
  announcement: { label: "Announcement", tone: "bg-brand-100 text-brand-700" },
};
// Kinds anyone can pick when writing a note.
export const PICKABLE: NoteKind[] = ["remark", "idea", "update", "shoutout"];

const colorOf = (n: TeamNote) => COLORS[(n.color as NoteColor) in COLORS ? (n.color as NoteColor) : "yellow"];
const kindOf = (n: TeamNote) => KINDS[(n.kind as NoteKind) in KINDS ? (n.kind as NoteKind) : "remark"];

export function isRecentOrOpen(n: TeamNote) {
  return !n.done_at || Date.now() - new Date(n.done_at).getTime() < DONE_DAYS * 86_400_000;
}

// Open before done, pinned first (newest pin on top), then newest first.
export function sortNotes(a: TeamNote, b: TeamNote) {
  if (!a.done_at !== !b.done_at) return a.done_at ? 1 : -1;
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  if (a.pinned && b.pinned) return (b.pinned_at ?? "").localeCompare(a.pinned_at ?? "");
  return b.created_at.localeCompare(a.created_at);
}

// The company's notes, kept up to date live.
export function useTeamNotes(workspaceId: string) {
  const [notes, setNotes] = useState<TeamNote[] | null>(null);
  const load = useCallback(async () => {
    const { data } = await supabase
      .from("team_notes")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(500);
    setNotes(data ?? []);
  }, [workspaceId]);
  useEffect(() => {
    load();
    // Your own changes show at once, without waiting for the live update.
    window.addEventListener(CHANGED, load);
    return () => window.removeEventListener(CHANGED, load);
  }, [load]);
  useLiveTable("team_notes", `workspace_id=eq.${workspaceId}`, load);
  // Deletes can't be filtered by company, so listen to all and reload.
  useEffect(() => {
    let t: number | undefined;
    const ch = supabase
      .channel(`team-notes-deletes:${workspaceId}`)
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "team_notes" }, () => {
        window.clearTimeout(t);
        t = window.setTimeout(load, 400);
      })
      .subscribe();
    return () => {
      window.clearTimeout(t);
      supabase.removeChannel(ch);
    };
  }, [workspaceId, load]);
  return { notes, reload: load };
}

const CHANGED = "team-notes-changed";
const notifyChanged = () => window.dispatchEvent(new Event(CHANGED));

// What the signed-in person may do with a note.
export function useNotePermissions() {
  const { session } = useAuth();
  const { isAdmin, canWrite } = useWorkspace();
  const me = session?.user.id ?? null;
  return {
    me,
    isAdmin,
    canWrite,
    canEdit: (n: TeamNote) => canWrite && n.author_id === me,
    canManage: (n: TeamNote) => canWrite && (n.author_id === me || isAdmin),
    canPin: canWrite && isAdmin,
  };
}

function when(iso: string) {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const days = Math.round((new Date(new Date().toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  if (days === 0) return `${time} today`;
  if (days === 1) return `${time} yesterday`;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: days > 300 ? "numeric" : undefined });
}

export function authorName(people: Person[], id: string | null) {
  if (!id) return "Former member";
  return nameOf(people, id) || "IWILLCRM support";
}

export function NoteCard({
  note,
  people,
  onEdit,
  clamp,
}: {
  note: TeamNote;
  people: Person[];
  onEdit: (n: TeamNote) => void;
  clamp?: boolean;
}) {
  const perm = useNotePermissions();
  const [menu, setMenu] = useState(false);
  const [error, setError] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const who = authorName(people, note.author_id);
  const c = colorOf(note);
  const k = kindOf(note);
  const done = !!note.done_at;

  useEffect(() => {
    if (!menu) return;
    const h = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [menu]);

  async function change(patch: Partial<TeamNote>) {
    setMenu(false);
    setError("");
    const { error } = await supabase.from("team_notes").update(patch).eq("id", note.id);
    if (error) setError(error.message);
    else notifyChanged();
  }
  async function remove() {
    setMenu(false);
    if (!window.confirm("Delete this note? This can't be undone.")) return;
    const { error } = await supabase.from("team_notes").delete().eq("id", note.id);
    if (error) setError(error.message);
    else notifyChanged();
  }

  const actions = [
    perm.canEdit(note) && { label: "Edit", run: () => onEdit(note) },
    perm.canPin && { label: note.pinned ? "Unpin" : "Pin to top", run: () => change({ pinned: !note.pinned }) },
    perm.canManage(note) && {
      label: done ? "Reopen" : "Mark done",
      run: () => change({ done_at: done ? null : new Date().toISOString() }),
    },
    perm.canManage(note) && { label: "Delete", run: remove, danger: true },
  ].filter(Boolean) as { label: string; run: () => void; danger?: boolean }[];

  return (
    <article
      className={`relative flex h-full flex-col rounded-xl p-4 shadow-sm ring-1 transition ${c.card} ${done ? "opacity-60" : ""}`}
    >
      <div className="flex items-start gap-2">
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${k.tone}`}>{k.label}</span>
        {note.pinned && (
          <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-600" title="Pinned">
            <Icon name="pin" className="h-3.5 w-3.5" /> Pinned
          </span>
        )}
        {done && (
          <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
            <Icon name="check" className="h-3.5 w-3.5" /> Done
          </span>
        )}
        {actions.length > 0 && (
          <div ref={ref} className="relative ml-auto -mt-1 -mr-1">
            <button
              className="rounded-md px-1.5 py-0.5 text-lg leading-none text-slate-500 hover:bg-slate-900/5 hover:text-slate-800"
              aria-label="Note options"
              onClick={() => setMenu(!menu)}
            >
              ⋯
            </button>
            {menu && (
              <div className="absolute right-0 z-20 mt-1 w-36 overflow-hidden rounded-lg bg-white py-1 text-sm shadow-lg ring-1 ring-slate-200">
                {actions.map((a) => (
                  <button
                    key={a.label}
                    className={`block w-full px-3 py-1.5 text-left hover:bg-slate-50 ${a.danger ? "text-red-600" : "text-slate-700"}`}
                    onClick={a.run}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <p className={`mt-2.5 text-sm leading-relaxed break-words whitespace-pre-wrap text-slate-800 ${clamp ? "line-clamp-6" : ""} ${done ? "line-through decoration-slate-400" : ""}`}>
        {note.body}
      </p>

      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}

      <div className="mt-auto flex items-center gap-2 pt-3">
        <Avatar name={who} className="h-6 w-6 text-[10px]" />
        <span className="min-w-0 truncate text-xs font-semibold text-slate-700">{who}</span>
        <span className="ml-auto shrink-0 text-[11px] text-slate-500" title={new Date(note.created_at).toLocaleString("en-IN")}>
          {when(note.created_at)}
          {note.edited_at && " · edited"}
        </span>
      </div>
      {done && note.done_by && (
        <p className="mt-1 text-[11px] text-slate-500">Done by {authorName(people, note.done_by)}</p>
      )}
    </article>
  );
}

// Write a new note or edit one of your own.
export function NoteEditor({ note, onClose }: { note: TeamNote | null; onClose: () => void }) {
  const { workspace } = useWorkspace();
  const perm = useNotePermissions();
  const [body, setBody] = useState(note?.body ?? "");
  const [color, setColor] = useState<NoteColor>((note?.color as NoteColor) ?? "yellow");
  const [kind, setKind] = useState<NoteKind>((note?.kind as NoteKind) ?? "remark");
  const [pinned, setPinned] = useState(note?.pinned ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const kinds = note && !PICKABLE.includes(note.kind as NoteKind) ? [...PICKABLE, note.kind as NoteKind] : PICKABLE;

  async function save() {
    const text = body.trim();
    if (!text) return setError("Write something first.");
    setBusy(true);
    setError("");
    const res = note
      ? await supabase.from("team_notes").update({ body: text, color, kind }).eq("id", note.id)
      : await supabase.from("team_notes").insert({ workspace_id: workspace.id, author_id: perm.me, body: text, color, kind, pinned });
    setBusy(false);
    if (res.error) return setError(res.error.message);
    notifyChanged();
    onClose();
  }

  return (
    <Modal title={note ? "Edit note" : "New note"} onClose={onClose}>
      <div className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <div className={`rounded-xl p-3 ring-1 transition ${COLORS[color].card}`}>
          <Textarea
            autoFocus
            rows={5}
            maxLength={MAX_NOTE}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
            }}
            placeholder="Share a remark, an idea or an update with the team…"
            className="border-0 bg-white/70 shadow-none"
          />
          <div className="mt-1 text-right text-[11px] text-slate-500">{body.length}/{MAX_NOTE}</div>
        </div>

        <div>
          <div className="mb-1.5 text-sm font-medium text-slate-700">Type</div>
          <div className="flex flex-wrap gap-2">
            {kinds.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={`rounded-full px-3 py-1.5 text-sm font-medium ring-1 transition ${
                  kind === k ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"
                }`}
              >
                {KINDS[k].label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-sm font-medium text-slate-700">Colour</div>
          <div className="flex gap-2">
            {(Object.keys(COLORS) as NoteColor[]).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                aria-label={COLORS[c].label}
                title={COLORS[c].label}
                className={`h-8 w-8 rounded-full ${COLORS[c].swatch} ring-offset-2 transition ${color === c ? "ring-2 ring-brand-600" : "ring-1 ring-slate-300 hover:ring-slate-400"}`}
              />
            ))}
          </div>
        </div>

        {!note && perm.canPin && (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
            Pin to the top of the board
          </label>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy}>{busy ? "Saving…" : note ? "Save" : "Post note"}</Button>
        </div>
      </div>
    </Modal>
  );
}

// Dashboard panel: pinned notes, then the latest, with a link to the full board.
export function DashboardBoard({ people }: { people: Person[] }) {
  const { workspace, canWrite } = useWorkspace();
  const { notes } = useTeamNotes(workspace.id);
  const [editing, setEditing] = useState<TeamNote | null | "new">(null);
  const open = (notes ?? []).filter((n) => !n.done_at).sort(sortNotes);
  const shown = open.slice(0, 4);

  return (
    <section className="min-w-0 rounded-2xl bg-white pb-5 shadow-sm ring-1 ring-slate-200/70">
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 pb-4">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">Team board</h2>
          <p className="mt-0.5 truncate text-[13px] text-slate-500">
            {open.length ? `${open.length} open note${open.length === 1 ? "" : "s"} from your team` : "Remarks, ideas and updates for everyone"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="board" className="rounded-lg px-3 py-1.5 text-sm font-semibold text-brand-600 hover:bg-brand-50">
            Open board
          </Link>
          {canWrite && (
            <Button onClick={() => setEditing("new")} className="py-1.5">
              <Icon name="plus" className="h-4 w-4" /> Note
            </Button>
          )}
        </div>
      </div>
      <div className="px-5">
        {notes === null ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => <div key={i} className="h-32 animate-pulse rounded-xl bg-slate-100" />)}
          </div>
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-xl bg-amber-50/60 px-5 py-6 text-center text-sm text-slate-600 ring-1 ring-amber-100">
            <Icon name="note" className="h-6 w-6 text-amber-500" />
            No notes yet. Post the first one for your team.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {shown.map((n, i) => (
              <div key={n.id} className={i >= 2 ? "hidden sm:block" : ""}>
                <NoteCard note={n} people={people} onEdit={setEditing} clamp />
              </div>
            ))}
          </div>
        )}
        {open.length > shown.length && (
          <Link to="board" className="mt-3 block text-center text-sm font-semibold text-brand-600 hover:underline">
            See all {open.length} notes
          </Link>
        )}
      </div>
      {editing && <NoteEditor note={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}
