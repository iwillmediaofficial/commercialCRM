import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Person } from "../../../lib/members";
import { Avatar } from "../../../components/AppShell";

export const EVERYONE = "everyone";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// People who can be mentioned: active members with a name, longest names first
// so "@Anu Raj" wins over "@Anu".
function mentionable(people: Person[]) {
  return people.filter((p) => p.is_active && p.full_name).sort((a, b) => b.full_name.length - a.full_name.length);
}

// Who a text mentions: every "@Full Name" of a teammate, and "@everyone" when allowed.
export function findMentions(text: string, people: Person[], allowAll: boolean) {
  const lower = text.toLowerCase();
  const ids = mentionable(people)
    .filter((p) => new RegExp(`(^|[^\\w@])@${esc(p.full_name.toLowerCase())}(?![\\w])`).test(lower))
    .map((p) => p.user_id);
  const all = allowAll && /(^|[^\w@])@everyone(?!\w)/.test(lower);
  return { mentions: ids, mention_all: all };
}

// Note text with @mentions highlighted.
export function RichText({ text, people }: { text: string; people: Person[] }) {
  const parts = useMemo(() => {
    const names = mentionable(people).map((p) => esc(p.full_name));
    names.push(EVERYONE);
    const re = new RegExp(`@(?:${names.join("|")})(?![\\w])`, "gi");
    const out: ReactNode[] = [];
    let last = 0;
    for (const m of text.matchAll(re)) {
      const i = m.index ?? 0;
      if (i > 0 && /[\w@]/.test(text[i - 1])) continue;
      if (i > last) out.push(text.slice(last, i));
      out.push(
        <span key={i} className="rounded bg-brand-100/80 px-0.5 font-semibold text-brand-700">
          {m[0]}
        </span>,
      );
      last = i + m[0].length;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }, [text, people]);
  return <>{parts}</>;
}

type Option = { id: string; name: string; sub?: string };

// Textarea with an @ picker: type @ and part of a name, then pick with a click,
// Enter or Tab. Ctrl+Enter calls onSubmit.
export function MentionInput({
  value,
  onChange,
  people,
  me,
  allowAll,
  onSubmit,
  rows = 3,
  placeholder,
  maxLength,
  autoFocus,
  className = "",
}: {
  value: string;
  onChange: (v: string) => void;
  people: Person[];
  me: string | null;
  allowAll: boolean;
  onSubmit?: () => void;
  rows?: number;
  placeholder?: string;
  maxLength?: number;
  autoFocus?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState<{ text: string; start: number } | null>(null);
  const [active, setActive] = useState(0);

  const options: Option[] = useMemo(() => {
    if (!query) return [];
    const q = query.text.toLowerCase();
    const list: Option[] = mentionable(people)
      .filter((p) => p.user_id !== me)
      .filter((p) => !q || p.full_name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || p.full_name.toLowerCase().startsWith(q))
      .sort((a, b) => a.full_name.localeCompare(b.full_name))
      .slice(0, 6)
      .map((p) => ({ id: p.user_id, name: p.full_name, sub: p.designation ?? p.role }));
    if (allowAll && EVERYONE.startsWith(q)) list.unshift({ id: EVERYONE, name: EVERYONE, sub: "Tell the whole team" });
    return list;
  }, [query, people, me, allowAll]);

  function detect(text: string, caret: number) {
    const before = text.slice(0, caret);
    const m = /(^|\s)@([^\s@]{0,30})$/.exec(before);
    if (m) {
      setQuery({ text: m[2], start: caret - m[2].length - 1 });
      setActive(0);
    } else setQuery(null);
  }

  function pick(o: Option) {
    if (!query || !ref.current) return;
    const caret = ref.current.selectionStart;
    const insert = `@${o.name} `;
    const next = value.slice(0, query.start) + insert + value.slice(caret);
    onChange(maxLength ? next.slice(0, maxLength) : next);
    setQuery(null);
    const pos = query.start + insert.length;
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, pos);
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (query && options.length) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActive((a) => (a + 1) % options.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActive((a) => (a - 1 + options.length) % options.length);
        return;
      }
      if ((e.key === "Enter" && !e.ctrlKey && !e.metaKey) || e.key === "Tab") {
        e.preventDefault();
        pick(options[active]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setQuery(null);
        return;
      }
    }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && onSubmit) {
      e.preventDefault();
      onSubmit();
    }
  }

  return (
    <div className="relative">
      <textarea
        ref={ref}
        rows={rows}
        autoFocus={autoFocus}
        maxLength={maxLength}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          detect(e.target.value, e.target.selectionStart);
        }}
        onKeyDown={onKeyDown}
        onClick={(e) => detect(value, e.currentTarget.selectionStart)}
        onBlur={() => window.setTimeout(() => setQuery(null), 150)}
        className={`block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm transition placeholder:text-slate-400 focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15 focus:outline-none ${className}`}
      />
      {query && options.length > 0 && (
        <ul
          role="listbox"
          aria-label="Mention someone"
          className="absolute left-0 z-30 mt-1 max-h-60 w-64 overflow-y-auto rounded-lg bg-white py-1 shadow-lg ring-1 ring-slate-200"
        >
          {options.map((o, i) => (
            <li key={o.id}>
              <button
                type="button"
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(o);
                }}
                onMouseEnter={() => setActive(i)}
                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${i === active ? "bg-brand-50" : ""}`}
              >
                {o.id === EVERYONE ? (
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-100 text-[11px] font-bold text-brand-700">@</span>
                ) : (
                  <Avatar name={o.name} className="h-6 w-6 text-[10px]" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-slate-800">{o.id === EVERYONE ? "@everyone" : o.name}</span>
                  {o.sub && <span className={`block truncate text-[11px] text-slate-500 ${o.id === EVERYONE ? "" : "capitalize"}`}>{o.sub}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
