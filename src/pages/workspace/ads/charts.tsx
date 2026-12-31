// Small hand-made SVG bar charts for the ad report. One y-axis per chart,
// thin rounded bars anchored to the baseline, a 2px gap between stacked
// segments, values as selective labels, and a hover tooltip on every bar.
import { useEffect, useRef, useState } from "react";

export const COLORS = {
  spend: "#257de0",
  leads: "#018F81",
  won: "#018F81",
  lost: "#f47230",
  open: "#cbd5e1",
  removed: "#94a3b8",
  rate: "#018F81",
};

export type Segment = { key: string; label: string; value: number; color: string };
export type Bar = { label: string; segments: Segment[]; top?: string; tip?: string[] };

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * p;
}

export function BarChart({
  bars,
  height = 200,
  format = (v: number) => String(v),
  refLine,
  legend,
  ariaLabel,
}: {
  bars: Bar[];
  height?: number;
  format?: (v: number) => string;
  refLine?: { value: number; label: string };
  legend?: { label: string; color: string }[];
  ariaLabel: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  // Draw at the real width of the box, so text and bars keep their size on wide screens.
  const boxRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width);
      if (w > 0) setW(Math.max(320, w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = height;
  const left = 52;
  const right = 8;
  const top = 18;
  const bottom = 26;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const totals = bars.map((b) => b.segments.reduce((s, x) => s + x.value, 0));
  const max = niceMax(Math.max(...totals, refLine?.value ?? 0, 0));
  const y = (v: number) => top + plotH - (v / max) * plotH;
  const slot = plotW / Math.max(bars.length, 1);
  const bw = Math.min(56, slot * 0.6);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const showLabels = bars.length <= 14;

  return (
    <div className="relative" ref={boxRef}>
      {legend && legend.length > 1 && (
        <div className="mb-1 flex flex-wrap gap-3 text-xs text-slate-600">
          {legend.map((l) => (
            <span key={l.label} className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: l.color }} /> {l.label}
            </span>
          ))}
          {refLine && (
            <span className="flex items-center gap-1">
              <span className="inline-block w-4 border-t-2 border-dashed border-slate-500" /> {refLine.label}
            </span>
          )}
        </div>
      )}
      {!legend && refLine && (
        <div className="mb-1 flex gap-1 text-xs text-slate-600">
          <span className="mt-1.5 inline-block w-4 border-t-2 border-dashed border-slate-500" /> {refLine.label}
        </div>
      )}
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={ariaLabel} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={W - right} y1={y(t)} y2={y(t)} stroke="#e2e8f0" strokeWidth={1} />
            <text x={left - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill="#64748b">{format(t)}</text>
          </g>
        ))}
        {bars.map((b, i) => {
          const cx = left + slot * i + slot / 2;
          let acc = 0;
          const total = totals[i];
          const segs = b.segments.filter((s) => s.value > 0);
          return (
            <g key={i} onMouseEnter={() => setHover(i)}>
              <rect x={left + slot * i} y={top} width={slot} height={plotH} fill={hover === i ? "#f1f5f9" : "transparent"} />
              {segs.map((s, j) => {
                const y0 = y(acc);
                acc += s.value;
                const y1 = y(acc);
                const isTop = j === segs.length - 1;
                const h = Math.max(0, y0 - y1 - (isTop ? 0 : 2));
                return (
                  <path
                    key={s.key}
                    d={roundedTop(cx - bw / 2, y1, bw, h, isTop ? 4 : 0)}
                    fill={s.color}
                  />
                );
              })}
              {showLabels && (b.top ?? (total > 0 ? format(total) : "")) && (
                <text x={cx} y={y(total) - 5} textAnchor="middle" fontSize={10.5} fontWeight={600} fill="#0f172a">
                  {b.top ?? format(total)}
                </text>
              )}
              <text x={cx} y={H - 8} textAnchor="middle" fontSize={10.5} fill="#475569">{b.label}</text>
            </g>
          );
        })}
        {refLine && refLine.value > 0 && (
          <line x1={left} x2={W - right} y1={y(refLine.value)} y2={y(refLine.value)} stroke="#64748b" strokeWidth={1.5} strokeDasharray="5 4" />
        )}
        <line x1={left} x2={W - right} y1={top + plotH} y2={top + plotH} stroke="#94a3b8" strokeWidth={1} />
      </svg>
      {hover !== null && bars[hover] && (
        <div
          className="pointer-events-none absolute top-6 z-10 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs text-white shadow-lg"
          style={{ left: `${Math.min(80, Math.max(2, ((left + slot * hover + slot / 2) / W) * 100 - 10))}%` }}
        >
          <div className="font-semibold">{bars[hover].label}</div>
          {(bars[hover].tip ?? bars[hover].segments.map((s) => `${s.label}: ${format(s.value)}`)).map((t) => (
            <div key={t}>{t}</div>
          ))}
        </div>
      )}
    </div>
  );
}

// A bar with a rounded top (data end) and a flat base.
function roundedTop(x: number, y: number, w: number, h: number, r: number) {
  if (h <= 0) return "";
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}
