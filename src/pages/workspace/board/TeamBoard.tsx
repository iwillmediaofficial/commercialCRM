import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { useWorkspace } from "../../../lib/workspace";
import { useMembers } from "../../../lib/members";
import { Icon } from "../../../components/icons";
import { Button, Input, Spinner } from "../../../components/ui";
import {
  DONE_DAYS,
  NoteCard,
  NoteEditor,
  authorName,
  isRecentOrOpen,
  mentionsMe,
  sortNotes,
  useNotePermissions,
  useTeamNotes,
  type TeamNote,
} from "./notes";
import { ShoutoutWall } from "./polls";

type Filter = "all" | "mentions" | "mine" | "pinned" | "ideas" | "polls" | "done";
const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["mentions", "Mentions me"],
  ["mine", "Mine"],
  ["pinned", "Pinned"],
  ["ideas", "Ideas"],
  ["polls", "Polls"],
  ["done", "Done"],
];

export default function TeamBoard() {
  const { workspace, canWrite } = useWorkspace();
  const people = useMembers(workspace.id);
  const { me } = useNotePermissions();
  const { notes, replies, reactions, acks, votes, views } = useTeamNotes(workspace.id);
  const [params, setParams] = useSearchParams();
  const focusId = params.get("note");
  const [filter, setFilter] = useState<Filter>(() => (FILTERS.some(([f]) => f === params.get("filter")) ? (params.get("filter") as Filter) : "all"));
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<TeamNote | null | "new">(null);

  // Opened from an alert: show that note (under Done if it's an old done one) and scroll to it.
  const focusNote = (notes ?? []).find((n) => n.id === focusId);
  useEffect(() => {
    if (!focusNote) return;
    setQ("");
    setFilter(isRecentOrOpen(focusNote) ? "all" : "done");
    const t = window.setTimeout(() => document.getElementById(`note-${focusNote.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 150);
    return () => window.clearTimeout(t);
  }, [focusNote?.id]);

  function pickFilter(f: Filter) {
    setFilter(f);
    if (params.has("note") || params.has("filter")) setParams({}, { replace: true });
  }

  const shown = useMemo(() => {
    const words = q.trim().toLowerCase();
    return (notes ?? [])
      .filter((n) => {
        switch (filter) {
          case "all": return isRecentOrOpen(n);
          case "mentions": return mentionsMe(n, replies[n.id], me) && isRecentOrOpen(n);
          case "mine": return n.author_id === me && isRecentOrOpen(n);
          case "pinned": return n.pinned && !n.done_at;
          case "ideas": return n.kind === "idea" && isRecentOrOpen(n);
          case "polls": return n.kind === "poll" && isRecentOrOpen(n);
          case "done": return !!n.done_at;
        }
      })
      .filter(
        (n) =>
          !words ||
          n.body.toLowerCase().includes(words) ||
          authorName(people, n.author_id).toLowerCase().includes(words) ||
          (replies[n.id] ?? []).some((r) => r.body.toLowerCase().includes(words)),
      )
      .sort(filter === "done" ? (a, b) => (b.done_at ?? "").localeCompare(a.done_at ?? "") : sortNotes);
  }, [notes, replies, filter, q, me, people]);

  const openCount = (notes ?? []).filter((n) => !n.done_at).length;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Team board</h1>
          <p className="mt-1 text-sm text-slate-500">
            Remarks, ideas and updates everyone in {workspace.name} can see. Type @ to mention someone. {openCount > 0 && `${openCount} open.`}
          </p>
        </div>
        {canWrite && (
          <Button onClick={() => setEditing("new")}>
            <Icon name="plus" className="h-4 w-4" /> Note
          </Button>
        )}
      </div>

      <ShoutoutWall notes={notes ?? []} people={people} />

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-0.5 text-sm font-semibold">
          {FILTERS.map(([f, label]) => (
            <button
              key={f}
              className={`rounded-md px-3 py-1.5 transition ${filter === f ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
              onClick={() => pickFilter(f)}
            >
              {label}
            </button>
          ))}
        </div>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notes, replies or names" className="w-full sm:ml-auto sm:w-64" />
      </div>

      {notes === null ? (
        <Spinner />
      ) : shown.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl bg-white px-5 py-12 text-center text-sm text-slate-500 ring-1 ring-slate-200/70">
          <Icon name="note" className="h-8 w-8 text-amber-500" />
          {q
            ? "No notes match your search."
            : filter === "done"
              ? "No done notes yet."
              : filter === "mentions"
                ? "No one has mentioned you yet."
                : filter === "all"
                  ? "No notes yet. Post the first one for your team."
                  : "No notes here yet."}
        </div>
      ) : (
        <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {shown.map((n) => (
            <NoteCard
              key={n.id}
              note={n}
              people={people}
              replies={replies[n.id]}
              reactions={reactions[n.id]}
              acks={acks[n.id]}
              votes={votes[n.id]}
              views={views[n.id]}
              onEdit={setEditing}
              focused={n.id === focusId}
            />
          ))}
        </div>
      )}

      {filter !== "done" && (notes ?? []).some((n) => n.done_at && !isRecentOrOpen(n)) && (
        <p className="text-center text-xs text-slate-500">Notes marked done more than {DONE_DAYS} days ago are under Done.</p>
      )}

      {editing && <NoteEditor note={editing === "new" ? null : editing} people={people} onClose={() => setEditing(null)} />}
    </>
  );
}
