import { useStore } from "../store";
import type { AcceptedEntry, Complexity } from "../types";
import { md } from "./ErrorCard";

/** -1 when a grows more slowly than b (better), 1 when faster, 0 when the same. */
function compare(a: (number | boolean)[], b: (number | boolean)[]) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = Number(a[i]), y = Number(b[i]);
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** After an accepted submit: the solution's estimated Big-O, why, and a nudge if something faster exists. */
export function ComplexityCard({ cx }: { cx: Complexity }) {
  const setHoverLine = useStore((s) => s.setHoverLine);
  const accepted = useStore((s) => s.accepted);
  const legend = Object.entries(cx.legend);
  return (
    <div className="cx-card">
      <div className="cx-head">
        <span className="cx-label">Your solution</span>
        <span className="cx-big">{cx.time}</span> <span className="muted">time</span>
        <span className="cx-sep">·</span>
        <span className="cx-big">{cx.space}</span> <span className="muted">extra space</span>
        <span className="cx-est" title="Worked out by reading your code's loops, calls and data structures; unusual code can fool it">
          {cx.confident ? "estimate" : "≈ rough estimate, may be off"}
        </span>
      </div>
      {legend.length > 0 && (
        <div className="muted small">
          where {legend.map(([s, d], k) => (
            <span key={s}>
              {k > 0 && ", "}
              <code>{s}</code> = {d}
            </span>
          ))}
          . The answer you return isn't counted as extra space.
        </div>
      )}
      {cx.reasons.length > 0 && (
        <ul className="cx-reasons">
          {cx.reasons.map((r, k) => (
            <li key={k} onMouseEnter={() => setHoverLine(r.line)} onMouseLeave={() => setHoverLine(null)}>
              <span className="cx-line">line {r.line}</span> {md(r.text)}
            </li>
          ))}
        </ul>
      )}
      {cx.advice ? (
        <div className="cx-advice">
          <div>
            🚀 <b>A {cx.advice.kind === "time" ? "faster" : "leaner"} approach exists:</b> {cx.advice.target}.
          </div>
          <div className="cx-tip">💡 {md(cx.advice.tip)}</div>
          <div className="muted small">Try it from a fresh editor; this submit is saved, so you can compare.</div>
        </div>
      ) : cx.optimal ? (
        <div className="cx-ok">✓ This matches the best known complexity for this problem.</div>
      ) : null}
      {accepted.length > 0 && <AcceptedTimeline entries={accepted} />}
    </div>
  );
}

/** Every accepted submit's complexity, oldest first: shows how the solution improved. No code. */
export function AcceptedTimeline({ entries }: { entries: AcceptedEntry[] }) {
  return (
    <div className="cx-timeline">
      <div className="cx-label">Your accepted solutions</div>
      <ol>
        {entries.map((e, k) => {
          const prev = k > 0 ? entries[k - 1] : null;
          const cmp = prev?.rank?.length && e.rank?.length ? compare(e.rank, prev.rank) : 0;
          return (
            <li key={e.run_id}>
              <span className="muted">{day(e.created_at)}</span> · <b>{e.time ?? "?"}</b> time · {e.space ?? "?"} space
              {e.optimal && <span className="cx-badge ok">optimal</span>}
              {cmp < 0 && <span className="cx-badge ok">↑ improved</span>}
              {cmp > 0 && <span className="cx-badge">slower than before</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
