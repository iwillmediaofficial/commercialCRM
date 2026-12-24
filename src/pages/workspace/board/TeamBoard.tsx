import { useMemo, useState } from "react";
import { useWorkspace } from "../../../lib/workspace";
import { useMembers } from "../../../lib/members";
import { Icon } from "../../../components/icons";
import { Button, Input, Spinner } from "../../../components/ui";
import { DONE_DAYS, NoteCard, NoteEditor, authorName, isRecentOrOpen, sortNotes, useNotePermissions, useTeamNotes, type TeamNote } from "./notes";

type Filter = "all" | "mine" | "pinned" | "ideas" | "done";
const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["mine", "Mine"],
  ["pinned", "Pinned"],
  ["ideas", "Ideas"],
  ["done", "Done"],
];

export default function TeamBoard() {
  const { workspace, canWrite } = useWorkspace();
  const people = useMembers(workspace.id);
  const { me } = useNotePermissions();
  const { notes } = useTeamNotes(workspace.id);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<TeamNote | null | "new">(null);

  const shown = useMemo(() => {
    const words = q.trim().toLowerCase();
    return (notes ?? [])
      .filter((n) => {
        switch (filter) {
          case "all": return isRecentOrOpen(n);
          case "mine": return n.author_id === me && isRecentOrOpen(n);
          case "pinned": return n.pinned && !n.done_at;
          case "ideas": return n.kind === "idea" && isRecentOrOpen(n);
          case "done": return !!n.done_at;
        }
      })
      .filter((n) => !words || n.body.toLowerCase().includes(words) || authorName(people, n.author_id).toLowerCase().includes(words))
      .sort(filter === "done" ? (a, b) => (b.done_at ?? "").localeCompare(a.done_at ?? "") : sortNotes);
  }, [notes, filter, q, me, people]);

  const openCount = (notes ?? []).filter((n) => !n.done_at).length;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Team board</h1>
          <p className="mt-1 text-sm text-slate-500">
            Remarks, ideas and updates everyone in {workspace.name} can see. {openCount > 0 && `${openCount} open.`}
          </p>
        </div>
        {canWrite && (
          <Button onClick={() => setEditing("new")}>
            <Icon name="plus" className="h-4 w-4" /> Note
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-0.5 text-sm font-semibold">
          {FILTERS.map(([f, label]) => (
            <button
              key={f}
              className={`rounded-md px-3 py-1.5 transition ${filter === f ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
              onClick={() => setFilter(f)}
            >
              {label}
            </button>
          ))}
        </div>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notes or names" className="w-full sm:ml-auto sm:w-64" />
      </div>

      {notes === null ? (
        <Spinner />
      ) : shown.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl bg-white px-5 py-12 text-center text-sm text-slate-500 ring-1 ring-slate-200/70">
          <Icon name="note" className="h-8 w-8 text-amber-500" />
          {q ? "No notes match your search." : filter === "done" ? "No done notes yet." : filter === "all" ? "No notes yet. Post the first one for your team." : "No notes here yet."}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {shown.map((n) => <NoteCard key={n.id} note={n} people={people} onEdit={setEditing} />)}
        </div>
      )}

      {filter !== "done" && (notes ?? []).some((n) => n.done_at && !isRecentOrOpen(n)) && (
        <p className="text-center text-xs text-slate-500">Notes marked done more than {DONE_DAYS} days ago are under Done.</p>
      )}

      {editing && <NoteEditor note={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}
