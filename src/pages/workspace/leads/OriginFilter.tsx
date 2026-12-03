// "Came from" filter: a lead link (or one Google Sheet tab of it), form,
// import or added by hand. Sheet tabs are listed right under their link.
import { useEffect, useState } from "react";
import { Select } from "../../../components/ui";
import { sheetTabsFor, type Origins } from "./leadOrigins";

// One option value carries the origin and, for a Sheet tab, the tab name.
const SEP = "\u001f";
const join = (from: string, tab: string) => (tab ? `${from}${SEP}${tab}` : from);

export default function OriginFilter({ workspaceId, origins, from, tab, onChange, className = "" }: {
  workspaceId: string;
  origins: Origins;
  from: string;
  tab: string;
  onChange: (from: string, tab: string) => void;
  className?: string;
}) {
  // Older servers don't list the tabs yet: look up the picked link's tabs then.
  const listed = origins.links.every((l) => Array.isArray(l.tabs));
  const [extra, setExtra] = useState<string[]>([]);
  const linkId = from.startsWith("link:") ? from.slice(5) : "";

  useEffect(() => {
    setExtra([]);
    if (!linkId || listed) return;
    let cancelled = false;
    sheetTabsFor(workspaceId, linkId).then((t) => !cancelled && setExtra(t));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, linkId, listed]);

  const tabsOf = (id: string, own?: string[]) => {
    const t = new Set([...(own ?? []), ...(id === linkId ? extra : [])]);
    if (id === linkId && tab) t.add(tab);
    return [...t].sort((a, b) => a.localeCompare(b));
  };

  return (
    <Select
      className={className}
      value={join(from, tab)}
      onChange={(e) => {
        const [f, t = ""] = e.target.value.split(SEP);
        onChange(f, t);
      }}
      aria-label="Came from"
    >
      <option value="">Came from: anywhere</option>
      {origins.links.length > 0 && (
        <optgroup label="Lead links">
          {origins.links.map((o) => {
            const tabs = tabsOf(o.id, o.tabs);
            return [
              <option key={o.id} value={`link:${o.id}`}>{tabs.length > 1 ? `${o.name} (all tabs)` : o.name}</option>,
              ...tabs.map((t) => (
                <option key={`${o.id}${SEP}${t}`} value={join(`link:${o.id}`, t)}>{"    "}Tab: {t}</option>
              )),
            ];
          })}
        </optgroup>
      )}
      {origins.forms.length > 0 && (
        <optgroup label="Lead forms">
          {origins.forms.map((o) => <option key={o.id} value={`form:${o.id}`}>{o.name}</option>)}
        </optgroup>
      )}
      {origins.imports.length > 0 && (
        <optgroup label="Excel imports">
          {origins.imports.map((o) => <option key={o.id} value={`import:${o.id}`}>{o.name}</option>)}
        </optgroup>
      )}
      <option value="manual">Added by hand</option>
    </Select>
  );
}
