import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { supabase, type Tables } from "../../../lib/supabase";
import { useAuth } from "../../../lib/auth";
import { useWorkspace } from "../../../lib/workspace";
import { useLiveTable } from "../../../lib/realtime";
import { nameOf, type Person } from "../../../lib/members";
import { Avatar } from "../../../components/AppShell";
import { Icon } from "../../../components/icons";
import { Alert, Button, Input, Modal } from "../../../components/ui";
import { MentionInput, RichText, findMentions } from "./mentions";
import { AnnouncementBar, LinkChip, LinkPicker, TurnIntoTask, type PickedLink } from "./extras";
import { PollBlock, PollFields, SeenBy, todayIST, toLocalInput, untilLabel, useMarkSeen, type NoteVote, type NoteView } from "./polls";

export type TeamNote = Tables<"team_notes">;
export type NoteReply = Tables<"team_note_replies">;
export type NoteReaction = Tables<"team_note_reactions">;
export type NoteAck = Tables<"team_note_acks">;
export type LinkType = "lead" | "client" | "work_item";

export const LINKS: Record<LinkType, { label: string; path: string }> = {
  lead: { label: "Lead", path: "leads" },
  client: { label: "Client", path: "clients" },
  work_item: { label: "Task", path: "work" },
};

export const REACTIONS: [string, string, string][] = [
  ["like", "👍", "Like"],
  ["tick", "✅", "Agree"],
  ["clap", "👏", "Well done"],
  ["heart", "❤️", "Love it"],
];
export type NoteColor = "yellow" | "green" | "blue" | "pink" | "orange";
export type NoteKind = "remark" | "idea" | "update" | "shoutout" | "announcement" | "poll";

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
  shoutout: { label: "★ Shout-out", tone: "bg-amber-100 text-amber-800" },
  announcement: { label: "Announcement", tone: "bg-brand-100 text-brand-700" },
  poll: { label: "Poll", tone: "bg-teal-100 text-teal-800" },
};
// Kinds anyone can pick when writing a note.
export const PICKABLE: NoteKind[] = ["remark", "idea", "update", "shoutout", "poll"];
// Owner and admins can also post announcements.
export const ADMIN_KINDS: NoteKind[] = [...PICKABLE, "announcement"];

const colorOf = (n: TeamNote) => COLORS[(n.color as NoteColor) in COLORS ? (n.color as NoteColor) : "yellow"];
const kindOf = (n: TeamNote) => KINDS[(n.kind as NoteKind) in KINDS ? (n.kind as NoteKind) : "remark"];

export function isRecentOrOpen(n: TeamNote) {
  return !n.done_at || Date.now() - new Date(n.done_at).getTime() < DONE_DAYS * 86_400_000;
}

// Open before done, announcements and pinned first (newest on top), then newest first.
export function sortNotes(a: TeamNote, b: TeamNote) {
  if (!a.done_at !== !b.done_at) return a.done_at ? 1 : -1;
  const aa = a.kind === "announcement", ba = b.kind === "announcement";
  if (aa !== ba) return aa ? -1 : 1;
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  if (a.pinned && b.pinned) return (b.pinned_at ?? "").localeCompare(a.pinned_at ?? "");
  return b.created_at.localeCompare(a.created_at);
}

// The company's notes, kept up to date live.
export function useTeamNotes(workspaceId: string) {
  const [notes, setNotes] = useState<TeamNote[] | null>(null);
  const [replies, setReplies] = useState<Record<string, NoteReply[]>>({});
  const [reactions, setReactions] = useState<Record<string, NoteReaction[]>>({});
  const [acks, setAcks] = useState<Record<string, NoteAck[]>>({});
  const [votes, setVotes] = useState<Record<string, NoteVote[]>>({});
  const [views, setViews] = useState<Record<string, NoteView[]>>({});
  const load = useCallback(async () => {
    const [n, r, x, a, v, s] = await Promise.all([
      supabase.from("team_notes").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(500),
      supabase.from("team_note_replies").select("*").eq("workspace_id", workspaceId).order("created_at").limit(3000),
      supabase.from("team_note_reactions").select("*").eq("workspace_id", workspaceId).order("created_at").limit(5000),
      supabase.from("team_note_acks").select("*").eq("workspace_id", workspaceId).order("acked_at").limit(5000),
      // Only your own votes and views come back, unless you wrote the note or are an admin.
      supabase.from("team_note_votes").select("*").eq("workspace_id", workspaceId).limit(5000),
      supabase.from("team_note_views").select("*").eq("workspace_id", workspaceId).limit(10000),
    ]);
    setVotes(group(v.data ?? []));
    setViews(group(s.data ?? []));
    setAcks(group(a.data ?? []));
    setReplies(group(r.data ?? []));
    setReactions(group(x.data ?? []));
    setNotes(n.data ?? []);
  }, [workspaceId]);
  useEffect(() => {
    load();
    // Your own changes show at once, without waiting for the live update.
    window.addEventListener(CHANGED, load);
    return () => window.removeEventListener(CHANGED, load);
  }, [load]);
  useLiveTable(["team_notes", "team_note_replies", "team_note_reactions", "team_note_acks", "team_note_votes"], `workspace_id=eq.${workspaceId}`, load);
  // Deletes can't be filtered by company, so listen to all and reload.
  useEffect(() => {
    let t: number | undefined;
    const fire = () => {
      window.clearTimeout(t);
      t = window.setTimeout(load, 400);
    };
    const ch = supabase.channel(`team-notes-deletes:${workspaceId}`);
    for (const table of ["team_notes", "team_note_replies", "team_note_reactions", "team_note_acks", "team_note_votes"]) {
      ch.on("postgres_changes", { event: "DELETE", schema: "public", table }, fire);
    }
    ch.subscribe();
    return () => {
      window.clearTimeout(t);
      supabase.removeChannel(ch);
    };
  }, [workspaceId, load]);
  return { notes, replies, reactions, acks, votes, views, reload: load };
}

function group<T extends { note_id: string }>(rows: T[]) {
  const out: Record<string, T[]> = {};
  for (const r of rows) (out[r.note_id] ??= []).push(r);
  return out;
}

// Does this note (or a reply on it) mention me?
export function mentionsMe(n: TeamNote, replies: NoteReply[] | undefined, me: string | null) {
  if (!me) return false;
  const hit = (x: { mentions: string[]; mention_all: boolean; author_id: string | null }) =>
    x.author_id !== me && (x.mention_all || x.mentions.includes(me));
  return hit(n) || (replies ?? []).some(hit);
}

const CHANGED = "team-notes-changed";
export const notifyChanged = () => window.dispatchEvent(new Event(CHANGED));

// What the signed-in person may do with a note.
export function useNotePermissions() {
  const { session } = useAuth();
  const { isAdmin, canWrite, hasModule } = useWorkspace();
  const me = session?.user.id ?? null;
  return {
    me,
    isAdmin,
    canWrite,
    canAdminWork: canWrite && isAdmin && hasModule("work"),
    // Staff with "Can add own work" may turn notes into tasks for themselves.
    canAddOwnWork: (people: Person[]) => canWrite && hasModule("work") && !!people.find((p) => p.user_id === me)?.can_add_own_work,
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
  replies = [],
  reactions = [],
  acks = [],
  votes = [],
  views = [],
  onEdit,
  compact,
  focused,
}: {
  note: TeamNote;
  people: Person[];
  replies?: NoteReply[];
  reactions?: NoteReaction[];
  acks?: NoteAck[];
  votes?: NoteVote[];
  views?: NoteView[];
  onEdit: (n: TeamNote) => void;
  compact?: boolean; // Dashboard: shorter text, replies open on the board
  focused?: boolean; // Opened from an alert: highlight and show replies
}) {
  const perm = useNotePermissions();
  const { hasModule } = useWorkspace();
  const [menu, setMenu] = useState(false);
  const [toTask, setToTask] = useState(false);
  const [open, setOpen] = useState(!!focused);
  const [error, setError] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const who = authorName(people, note.author_id);
  const c = colorOf(note);
  const k = kindOf(note);
  const done = !!note.done_at;
  const box = useRef<HTMLElement>(null);
  const canSeeWho = perm.isAdmin || note.author_id === perm.me;
  useMarkSeen(box, note, !perm.me || note.author_id === perm.me || views.some((v) => v.user_id === perm.me));

  useEffect(() => {
    if (focused) setOpen(true);
  }, [focused]);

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
  async function react(emoji: string) {
    if (!perm.canWrite || !perm.me) return;
    setError("");
    const mine = reactions.some((r) => r.emoji === emoji && r.user_id === perm.me);
    const { error } = mine
      ? await supabase.from("team_note_reactions").delete().eq("note_id", note.id).eq("user_id", perm.me).eq("emoji", emoji)
      : await supabase.from("team_note_reactions").insert({ note_id: note.id, emoji, workspace_id: note.workspace_id, user_id: perm.me });
    if (error) setError(error.message);
    else notifyChanged();
  }

  const actions = [
    perm.canEdit(note) && {
      label: "Edit",
      run: () => {
        setMenu(false);
        onEdit(note);
      },
    },
    perm.canPin && { label: note.pinned ? "Unpin" : "Pin to top", run: () => change({ pinned: !note.pinned }) },
    hasModule("work") && note.link_type !== "work_item" && (perm.canAdminWork || perm.canAddOwnWork(people)) && {
      label: "Turn into task",
      run: () => {
        setMenu(false);
        setToTask(true);
      },
    },
    note.kind === "poll" && perm.canManage(note) && !done && {
      label: note.poll_closed_at || (note.poll_closes_at && new Date(note.poll_closes_at).getTime() <= Date.now()) ? "Reopen poll" : "Close poll",
      run: () =>
        change(
          note.poll_closed_at || note.poll_closes_at
            ? { poll_closed_at: null, poll_closes_at: null }
            : { poll_closed_at: new Date().toISOString() },
        ),
    },
    perm.canManage(note) && {
      label: done ? "Reopen" : "Mark done",
      run: () => change({ done_at: done ? null : new Date().toISOString() }),
    },
    perm.canManage(note) && { label: "Delete", run: remove, danger: true },
  ].filter(Boolean) as { label: string; run: () => void; danger?: boolean }[];

  const counts = REACTIONS.map(([key, emoji, label]) => {
    const rs = reactions.filter((r) => r.emoji === key);
    return { key, emoji, label, count: rs.length, mine: rs.some((r) => r.user_id === perm.me), names: rs.map((r) => authorName(people, r.user_id)) };
  });
  const replyLabel = replies.length ? `${replies.length} repl${replies.length === 1 ? "y" : "ies"}` : "Reply";

  return (
    <article
      ref={box}
      id={`note-${note.id}`}
      className={`relative flex h-full flex-col rounded-xl p-4 shadow-sm ring-1 transition ${c.card} ${done ? "opacity-70" : ""} ${focused ? "ring-2 ring-brand-500" : ""} ${note.kind === "announcement" && !done ? "border-l-4 border-brand-500" : ""}`}
    >
      <div className="flex items-start gap-2">
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${k.tone}`}>{k.label}</span>
        {note.pinned && (
          <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-600" title="Pinned">
            <Icon name="pin" className="h-3.5 w-3.5" /> Pinned
          </span>
        )}
        {note.show_until && !done && (
          <span className="text-[11px] font-semibold text-slate-500" title="Moves to Done after this day">
            Until {untilLabel(note.show_until)}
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

      <p className={`mt-2.5 text-sm leading-relaxed break-words whitespace-pre-wrap text-slate-800 ${compact ? "line-clamp-6" : ""} ${done ? "line-through decoration-slate-400" : ""}`}>
        <RichText text={note.body} people={people} />
      </p>

      <PollBlock note={note} votes={votes} people={people} me={perm.me} canWrite={perm.canWrite} canSeeVoters={canSeeWho} onChanged={notifyChanged} />
      <LinkChip note={note} />
      <AnnouncementBar note={note} acks={acks} people={people} me={perm.me} isAdmin={perm.isAdmin} canWrite={perm.canWrite} />

      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}

      <div className="mt-auto flex items-center gap-2 pt-3">
        <Avatar name={who} className="h-6 w-6 text-[10px]" />
        <span className="min-w-0 truncate text-xs font-semibold text-slate-700">{who}</span>
        <span className="ml-auto shrink-0 text-[11px] text-slate-500" title={new Date(note.created_at).toLocaleString("en-IN")}>
          {when(note.created_at)}
          {note.edited_at && " · edited"}
        </span>
      </div>
      {done && <p className="mt-1 text-[11px] text-slate-500">{note.done_by ? `Done by ${authorName(people, note.done_by)}` : note.show_until ? "Moved to Done after its date" : "Done"}</p>}
      <SeenBy note={note} views={views} people={people} canSeeNames={canSeeWho && !compact} />

      <div className="mt-2.5 flex flex-wrap items-center gap-1 border-t border-slate-900/5 pt-2.5">
        {counts
          .filter((x) => !compact || x.count > 0)
          .map((x) => (
            <button
              key={x.key}
              type="button"
              onClick={() => react(x.key)}
              disabled={!perm.canWrite}
              title={x.count ? `${x.label}: ${x.names.join(", ")}` : x.label}
              aria-label={`${x.label}${x.count ? ` (${x.count})` : ""}`}
              aria-pressed={x.mine}
              className={`inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs transition ${
                x.mine ? "bg-brand-100 font-semibold text-brand-700 ring-1 ring-brand-300" : x.count ? "bg-white/70 text-slate-700 ring-1 ring-slate-900/10 hover:bg-white" : "text-slate-500 hover:bg-white/70"
              }`}
            >
              <span className={x.count ? "" : "opacity-50"}>{x.emoji}</span>
              {x.count > 0 && x.count}
            </button>
          ))}
        {compact ? (
          <Link to={`board?note=${note.id}`} className="ml-auto inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs font-semibold text-slate-600 hover:bg-white/70">
            <Icon name="chat" className="h-3.5 w-3.5" /> {replyLabel}
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            className="ml-auto inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs font-semibold text-slate-600 hover:bg-white/70"
          >
            <Icon name="chat" className="h-3.5 w-3.5" /> {open ? "Hide replies" : replyLabel}
          </button>
        )}
      </div>

      {open && !compact && <Replies note={note} replies={replies} people={people} />}
      {toTask && <TurnIntoTask note={note} people={people} me={perm.me} isAdmin={perm.canAdminWork} onClose={() => setToTask(false)} />}
    </article>
  );
}

function Replies({ note, replies, people }: { note: TeamNote; replies: NoteReply[]; people: Person[] }) {
  const perm = useNotePermissions();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError("");
    const m = findMentions(body, people, perm.isAdmin);
    const { error } = await supabase
      .from("team_note_replies")
      .insert({ workspace_id: note.workspace_id, note_id: note.id, author_id: perm.me, body, ...m });
    setBusy(false);
    if (error) return setError(error.message);
    setText("");
    notifyChanged();
  }
  async function remove(r: NoteReply) {
    if (!window.confirm("Delete this reply?")) return;
    const { error } = await supabase.from("team_note_replies").delete().eq("id", r.id);
    if (error) setError(error.message);
    else notifyChanged();
  }

  return (
    <div className="mt-2 space-y-3 rounded-lg bg-white/60 p-3">
      {replies.length === 0 && <p className="text-xs text-slate-500">No replies yet.</p>}
      {replies.map((r) => {
        const who = authorName(people, r.author_id);
        const canDelete = perm.canWrite && (r.author_id === perm.me || perm.isAdmin);
        return (
          <div key={r.id} className="group flex gap-2">
            <Avatar name={who} className="h-6 w-6 text-[10px]" />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="truncate text-xs font-semibold text-slate-800">{who}</span>
                <span className="shrink-0 text-[11px] text-slate-500">{when(r.created_at)}</span>
                {canDelete && (
                  <button
                    onClick={() => remove(r)}
                    className="ml-auto text-[11px] text-slate-400 opacity-0 transition group-hover:opacity-100 hover:text-red-600 focus:opacity-100"
                  >
                    Delete
                  </button>
                )}
              </div>
              <p className="text-sm break-words whitespace-pre-wrap text-slate-700">
                <RichText text={r.body} people={people} />
              </p>
            </div>
          </div>
        );
      })}
      {error && <p className="text-xs text-red-600">{error}</p>}
      {perm.canWrite && (
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <MentionInput
              value={text}
              onChange={setText}
              people={people}
              me={perm.me}
              allowAll={perm.isAdmin}
              onSubmit={send}
              rows={2}
              maxLength={MAX_NOTE}
              placeholder="Reply… (@ to mention)"
              className="resize-none"
            />
          </div>
          <Button onClick={send} disabled={busy || !text.trim()} className="py-2">
            {busy ? "Sending…" : "Send"}
          </Button>
        </div>
      )}
    </div>
  );
}

// Write a new note or edit one of your own.
export function NoteEditor({ note, people, onClose }: { note: TeamNote | null; people: Person[]; onClose: () => void }) {
  const { workspace } = useWorkspace();
  const perm = useNotePermissions();
  const [body, setBody] = useState(note?.body ?? "");
  const [color, setColor] = useState<NoteColor>((note?.color as NoteColor) ?? "yellow");
  const [kind, setKind] = useState<NoteKind>((note?.kind as NoteKind) ?? "remark");
  const [pinned, setPinned] = useState(note?.pinned ?? false);
  const [link, setLink] = useState<PickedLink | null>(
    note?.link_type && note.link_id ? { type: note.link_type as LinkType, id: note.link_id, label: note.link_label ?? "" } : null,
  );
  const [options, setOptions] = useState<string[]>(note?.poll_options ?? ["", ""]);
  const [closesAt, setClosesAt] = useState(toLocalInput(note?.poll_closes_at ?? null));
  const [until, setUntil] = useState(note?.show_until ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const base = perm.isAdmin ? ADMIN_KINDS : PICKABLE;
  // A poll stays a poll; other notes can't become one once posted.
  const kinds: NoteKind[] = note
    ? note.kind === "poll"
      ? ["poll"]
      : [...base.filter((k) => k !== "poll"), ...(base.includes(note.kind as NoteKind) ? [] : [note.kind as NoteKind])]
    : base;
  const votesIn = (note?.poll_counts ?? []).reduce((a, b) => a + b, 0) > 0;
  const found = findMentions(body, people, perm.isAdmin);
  const tagged = found.mention_all ? ["everyone"] : found.mentions.map((id) => nameOf(people, id));

  async function save() {
    const text = body.trim();
    if (!text) return setError(kind === "poll" ? "Write your question first." : "Write something first.");
    const opts = options.map((o) => o.trim()).filter(Boolean);
    if (kind === "poll") {
      if (opts.length < 2) return setError("Add at least 2 options.");
      if (new Set(opts.map((o) => o.toLowerCase())).size !== opts.length) return setError("Each option must be different.");
      if (closesAt && new Date(closesAt).getTime() <= Date.now() && closesAt !== toLocalInput(note?.poll_closes_at ?? null))
        return setError("Pick a closing time in the future.");
    }
    setBusy(true);
    setError("");
    const m = findMentions(text, people, perm.isAdmin);
    const linked = {
      link_type: link?.type ?? null,
      link_id: link?.id ?? null,
      show_until: until || null,
      ...(kind === "poll"
        ? { ...(votesIn ? {} : { poll_options: opts }), poll_closes_at: closesAt ? new Date(closesAt).toISOString() : null }
        : {}),
    };
    const res = note
      ? await supabase.from("team_notes").update({ body: text, color, kind, ...m, ...linked }).eq("id", note.id)
      : await supabase.from("team_notes").insert({ workspace_id: workspace.id, author_id: perm.me, body: text, color, kind, pinned, ...m, ...linked });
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
          <MentionInput
            autoFocus
            rows={5}
            maxLength={MAX_NOTE}
            value={body}
            onChange={setBody}
            people={people}
            me={perm.me}
            allowAll={perm.isAdmin}
            onSubmit={save}
            placeholder={kind === "poll" ? "Ask the team a question… e.g. Which day suits the team outing?" : "Share a remark, an idea or an update with the team… Type @ to mention someone."}
            className="border-0 bg-white/70 shadow-none"
          />
          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <span className="min-w-0 truncate">{tagged.length > 0 && `Will notify: ${tagged.join(", ")}`}</span>
            <span className="shrink-0">{body.length}/{MAX_NOTE}</span>
          </div>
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

        {kind === "poll" && (
          <PollFields options={options} onOptions={setOptions} closesAt={closesAt} onClosesAt={setClosesAt} locked={votesIn} />
        )}

        {kind === "announcement" && (
          <p className="-mt-2 text-xs text-slate-500">Everyone gets an alert, and the board shows who has tapped "Got it".</p>
        )}

        <div>
          <div className="mb-1.5 text-sm font-medium text-slate-700">Link a lead, client or task</div>
          <LinkPicker value={link} onChange={setLink} />
        </div>

        <div>
          <label htmlFor="note-until" className="mb-1.5 block text-sm font-medium text-slate-700">
            Show until <span className="font-normal text-slate-500">(optional, moves to Done after this day)</span>
          </label>
          <div className="flex items-center gap-2">
            <Input id="note-until" type="date" value={until} min={todayIST()} onChange={(e) => setUntil(e.target.value)} className="sm:w-48" />
            {until && (
              <button type="button" onClick={() => setUntil("")} className="text-sm text-slate-500 hover:underline">
                Clear
              </button>
            )}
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
  const { me } = useNotePermissions();
  const { notes, replies, reactions, acks, votes, views } = useTeamNotes(workspace.id);
  const [editing, setEditing] = useState<TeamNote | null | "new">(null);
  const open = (notes ?? []).filter((n) => !n.done_at).sort(sortNotes);
  const shown = open.slice(0, 4);
  const forMe = open.filter((n) => mentionsMe(n, replies[n.id], me)).length;

  return (
    <section className="min-w-0 rounded-2xl bg-white pb-5 shadow-sm ring-1 ring-slate-200/70">
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 pb-4">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">Team board</h2>
          <p className="mt-0.5 truncate text-[13px] text-slate-500">
            {open.length ? `${open.length} open note${open.length === 1 ? "" : "s"} from your team` : "Remarks, ideas and updates for everyone"}
            {forMe > 0 && (
              <Link to="board?filter=mentions" className="ml-2 font-semibold text-brand-600 hover:underline">
                {forMe} mention{forMe === 1 ? "" : "s"} of you
              </Link>
            )}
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
                <NoteCard note={n} people={people} replies={replies[n.id]} reactions={reactions[n.id]} acks={acks[n.id]} votes={votes[n.id]} views={views[n.id]} onEdit={setEditing} compact />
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
      {editing && <NoteEditor note={editing === "new" ? null : editing} people={people} onClose={() => setEditing(null)} />}
    </section>
  );
}
