// Phase 4 of the Team board: quick polls, "Seen by", "Show until" and the shout-out wall.
import { useEffect, useMemo, useState, type RefObject } from "react";
import { supabase, type Tables } from "../../../lib/supabase";
import type { Person } from "../../../lib/members";
import { Avatar } from "../../../components/AppShell";
import { Icon } from "../../../components/icons";
import { Input } from "../../../components/ui";

type TeamNote = Tables<"team_notes">;
export type NoteVote = Tables<"team_note_votes">;
export type NoteView = Tables<"team_note_views">;

export const MAX_OPTIONS = 4;
export const MAX_OPTION = 80;

const fullName = (people: Person[], id: string) => people.find((p) => p.user_id === id)?.full_name || "Former member";

export function pollClosed(n: TeamNote) {
  return !!n.poll_closed_at || !!n.done_at || (!!n.poll_closes_at && new Date(n.poll_closes_at).getTime() <= Date.now());
}

function shortDate(iso: string, withTime: boolean) {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
  return withTime ? `${day}, ${d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}` : day;
}

// "Show until" date (yyyy-mm-dd) shown as "Fri 26 Dec".
export function untilLabel(date: string) {
  return shortDate(`${date}T12:00:00`, false);
}

// Today's date in India, as yyyy-mm-dd, for the date picker's minimum.
export function todayIST() {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

// The vote buttons with live bars.
export function PollBlock({
  note,
  votes,
  people,
  me,
  canWrite,
  canSeeVoters,
  onChanged,
}: {
  note: TeamNote;
  votes: NoteVote[];
  people: Person[];
  me: string | null;
  canWrite: boolean;
  canSeeVoters: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showVoters, setShowVoters] = useState(false);
  if (note.kind !== "poll" || !note.poll_options) return null;
  const options = note.poll_options;
  const counts = options.map((_, i) => note.poll_counts?.[i] ?? 0);
  const total = counts.reduce((a, b) => a + b, 0);
  const mine = votes.find((v) => v.user_id === me);
  const closed = pollClosed(note);
  const canVote = canWrite && !!me && !closed;
  const top = Math.max(...counts);

  async function vote(choice: number) {
    if (!canVote || busy || !me) return;
    setBusy(true);
    setError("");
    const { error } = !mine
      ? await supabase.from("team_note_votes").insert({ note_id: note.id, workspace_id: note.workspace_id, user_id: me, choice })
      : mine.choice === choice
        ? await supabase.from("team_note_votes").delete().eq("note_id", note.id).eq("user_id", me)
        : await supabase.from("team_note_votes").update({ choice }).eq("note_id", note.id).eq("user_id", me);
    setBusy(false);
    if (error) setError(error.message);
    else onChanged();
  }

  return (
    <div className="mt-2.5 space-y-1.5">
      {options.map((label, i) => {
        const pct = total ? Math.round((counts[i] / total) * 100) : 0;
        const picked = mine?.choice === i;
        const winner = closed && total > 0 && counts[i] === top;
        return (
          <button
            key={i}
            type="button"
            onClick={() => vote(i)}
            disabled={!canVote || busy}
            aria-pressed={picked}
            title={canVote ? (picked ? "Tap again to take back your vote" : "Vote for this") : undefined}
            className={`relative block w-full overflow-hidden rounded-lg bg-white/70 px-3 py-2 text-left text-sm ring-1 transition ${
              picked ? "ring-2 ring-brand-500" : "ring-slate-900/10"
            } ${canVote ? "hover:bg-white" : "cursor-default"}`}
          >
            <span
              className={`absolute inset-y-0 left-0 transition-all duration-500 ${picked || winner ? "bg-brand-100" : "bg-slate-900/5"}`}
              style={{ width: `${pct}%` }}
              aria-hidden
            />
            <span className="relative flex items-center gap-2">
              {picked && <Icon name="check" className="h-3.5 w-3.5 shrink-0 text-brand-700" />}
              <span className={`min-w-0 flex-1 break-words ${picked || winner ? "font-semibold text-slate-900" : "text-slate-700"}`}>{label}</span>
              <span className="shrink-0 text-xs font-semibold text-slate-600">
                {counts[i]} · {pct}%
              </span>
            </span>
            {canSeeVoters && showVoters && (
              <span className="relative mt-1 block text-[11px] text-slate-500">
                {votes.filter((v) => v.choice === i).map((v) => fullName(people, v.user_id)).join(", ") || "No votes"}
              </span>
            )}
          </button>
        );
      })}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
        <span className="font-semibold">
          {total} vote{total === 1 ? "" : "s"}
        </span>
        <span>
          ·{" "}
          {note.poll_closed_at || note.done_at
            ? "Poll closed"
            : note.poll_closes_at
              ? closed
                ? `Closed ${shortDate(note.poll_closes_at, true)}`
                : `Closes ${shortDate(note.poll_closes_at, true)}`
              : canVote
                ? mine
                  ? "Tap another option to change your vote"
                  : "Tap an option to vote"
                : "Open"}
        </span>
        {canSeeVoters && total > 0 && (
          <button type="button" onClick={() => setShowVoters(!showVoters)} className="ml-auto font-semibold text-slate-600 hover:underline">
            {showVoters ? "Hide names" : "See who voted"}
          </button>
        )}
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}

// Option inputs for a new poll (or one nobody has voted on yet).
export function PollFields({
  options,
  onOptions,
  closesAt,
  onClosesAt,
  locked,
}: {
  options: string[];
  onOptions: (o: string[]) => void;
  closesAt: string;
  onClosesAt: (v: string) => void;
  locked: boolean;
}) {
  const set = (i: number, v: string) => onOptions(options.map((o, j) => (j === i ? v : o)));
  return (
    <div className="space-y-3">
      <div>
        <div className="mb-1.5 text-sm font-medium text-slate-700">Options</div>
        {locked && <p className="mb-1.5 text-xs text-slate-500">People have voted, so the options can't change.</p>}
        <div className="space-y-2">
          {options.map((o, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                value={o}
                onChange={(e) => set(i, e.target.value)}
                maxLength={MAX_OPTION}
                placeholder={`Option ${i + 1}`}
                disabled={locked}
                aria-label={`Option ${i + 1}`}
              />
              {!locked && options.length > 2 && (
                <button
                  type="button"
                  onClick={() => onOptions(options.filter((_, j) => j !== i))}
                  className="shrink-0 rounded-md px-2 py-1 text-slate-400 hover:bg-slate-100 hover:text-red-600"
                  aria-label={`Remove option ${i + 1}`}
                >
                  <Icon name="close" className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </div>
        {!locked && options.length < MAX_OPTIONS && (
          <button type="button" onClick={() => onOptions([...options, ""])} className="mt-2 text-sm font-semibold text-brand-600 hover:underline">
            + Add option
          </button>
        )}
      </div>
      <div>
        <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="poll-closes">
          Close voting on <span className="font-normal text-slate-500">(optional)</span>
        </label>
        <div className="flex items-center gap-2">
          <Input id="poll-closes" type="datetime-local" value={closesAt} onChange={(e) => onClosesAt(e.target.value)} className="sm:w-60" />
          {closesAt && (
            <button type="button" onClick={() => onClosesAt("")} className="text-sm text-slate-500 hover:underline">
              Clear
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ISO time <-> the value a datetime-local input uses (local time).
export function toLocalInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

// "Seen by 4", with names for the writer and admins.
export function SeenBy({
  note,
  views,
  people,
  canSeeNames,
}: {
  note: TeamNote;
  views: NoteView[];
  people: Person[];
  canSeeNames: boolean;
}) {
  const [show, setShow] = useState(false);
  if (!note.seen_count && !canSeeNames) return null;
  const seen = new Set(views.map((v) => v.user_id));
  const team = people.filter((p) => p.is_active && p.user_id !== note.author_id);
  const notYet = team.filter((p) => !seen.has(p.user_id));
  const label = note.seen_count ? `Seen by ${note.seen_count}` : "Not seen yet";
  return (
    <div className="mt-1 text-[11px] text-slate-500">
      {canSeeNames ? (
        <button type="button" onClick={() => setShow(!show)} className="inline-flex items-center gap-1 hover:text-slate-700 hover:underline" aria-expanded={show}>
          <Icon name="eye" className="h-3.5 w-3.5" /> {label}
        </button>
      ) : (
        <span className="inline-flex items-center gap-1">
          <Icon name="eye" className="h-3.5 w-3.5" /> {label}
        </span>
      )}
      {show && canSeeNames && (
        <div className="mt-1.5 space-y-1 rounded-lg bg-white/70 p-2 text-slate-600">
          {views.length > 0 && (
            <p>
              <span className="font-semibold text-emerald-700">Seen:</span>{" "}
              {[...views].sort((a, b) => a.seen_at.localeCompare(b.seen_at)).map((v) => fullName(people, v.user_id)).join(", ")}
            </p>
          )}
          {notYet.length > 0 && (
            <p>
              <span className="font-semibold text-amber-700">Not yet:</span> {notYet.map((p) => p.full_name).join(", ")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// Notes count as seen after 2 seconds on screen. Sent in small batches.
const queued = new Set<string>();
const sent = new Set<string>();
let flushTimer: number | undefined;
function queueSeen(id: string) {
  if (sent.has(id)) return;
  queued.add(id);
  window.clearTimeout(flushTimer);
  flushTimer = window.setTimeout(async () => {
    const ids = [...queued];
    queued.clear();
    ids.forEach((x) => sent.add(x));
    const { error } = await supabase.rpc("mark_notes_seen", { p_ids: ids });
    if (error) ids.forEach((x) => sent.delete(x));
  }, 800);
}

export function useMarkSeen(ref: RefObject<HTMLElement | null>, note: TeamNote, skip: boolean) {
  const id = note.id;
  useEffect(() => {
    const el = ref.current;
    if (skip || !el || sent.has(id) || typeof IntersectionObserver === "undefined") return;
    let t: number | undefined;
    const io = new IntersectionObserver(
      ([e]) => {
        window.clearTimeout(t);
        if (e.isIntersecting) {
          t = window.setTimeout(() => {
            if (document.visibilityState === "visible") {
              queueSeen(id);
              io.disconnect();
            }
          }, 2000);
        }
      },
      { threshold: 0.5 },
    );
    io.observe(el);
    return () => {
      window.clearTimeout(t);
      io.disconnect();
    };
  }, [ref, id, skip]);
}

// Who was thanked most in Shout-out notes this month (top 5).
export function ShoutoutWall({ notes, people }: { notes: TeamNote[]; people: Person[] }) {
  const leaders = useMemo(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const tally = new Map<string, number>();
    for (const n of notes) {
      if (n.kind !== "shoutout" || new Date(n.created_at).getTime() < start) continue;
      for (const id of new Set(n.mentions)) {
        if (id !== n.author_id) tally.set(id, (tally.get(id) ?? 0) + 1);
      }
    }
    return [...tally.entries()]
      .filter(([id]) => people.some((p) => p.user_id === id))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
  }, [notes, people]);
  const [open, setOpen] = useState(true);
  const month = new Date().toLocaleDateString("en-IN", { month: "long" });
  if (leaders.length === 0) return null;
  return (
    <section className="rounded-2xl bg-gradient-to-r from-amber-50 to-orange-50 px-4 py-3 ring-1 ring-amber-200/70">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 text-left" aria-expanded={open}>
        <Icon name="star" className="h-4 w-4 text-amber-500" />
        <h2 className="text-sm font-semibold text-slate-900">Shout-outs in {month}</h2>
        <span className="ml-auto text-xs text-slate-500">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <ol className="mt-2.5 flex flex-wrap gap-2">
          {leaders.map(([id, count], i) => {
            const name = fullName(people, id);
            return (
              <li key={id} className="flex items-center gap-2 rounded-full bg-white/80 py-1 pr-3 pl-1 text-sm ring-1 ring-amber-200">
                <Avatar name={name} className="h-6 w-6 text-[10px]" />
                <span className="font-semibold text-slate-800">
                  {i === 0 && "🏆 "}
                  {name}
                </span>
                <span className="text-xs text-slate-500">
                  {count} shout-out{count === 1 ? "" : "s"}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
