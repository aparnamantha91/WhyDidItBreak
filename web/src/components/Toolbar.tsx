import type { ReactNode } from "react";
import { useStore, type View } from "../store";
import { duration, joiner } from "../format";
import { LEVEL_ICON } from "./Problems";
import { ProblemTags, StruggleHint } from "./TagPicker";

/** The open problem's accepted solutions, by estimated Big-O: latest first in bold, earlier ones after. */
function AcceptedComplexity() {
  const accepted = useStore((s) => s.accepted).filter((a) => a.time);
  const last = accepted[accepted.length - 1];
  return (
    <div className="sh-cx" title="Estimated from your accepted code's loops, calls and data structures">
      <span className="sh-cx-label">Your solution</span>
      <b>{last.time}</b> time · <b>{last.space}</b> space
      {last.optimal ? (
        <span className="sh-cx-ok">✓ optimal</span>
      ) : last.best ? (
        <span className="sh-cx-better">
          → {last.best.time} time{last.best.space !== last.space ? `, ${last.best.space} space` : ""} is possible
        </span>
      ) : null}
      {accepted.length > 1 && (
        <span className="sh-cx-hist">
          {accepted.length} accepted: {accepted.map((a) => a.time).join(" → ")}
        </span>
      )}
    </div>
  );
}

const SPEEDS: [string, number][] = [
  ["0.1×", 4500],
  ["0.25×", 1800],
  ["0.5×", 900],
  ["1×", 450],
  ["2×", 220],
  ["4×", 100],
  ["10×", 35],
];

/** Small line icons for the app nav, drawn in the current text colour. */
const ICON: Record<View, ReactNode> = {
  problems: (
    <>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <path d="M4 6h.01M4 12h.01M4 18h.01" strokeWidth="3" />
    </>
  ),
  studio: <path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16" />,
  learnings: (
    <>
      <path d="M9 18h6M10 21h4" />
      <path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" />
    </>
  ),
};
const NAV: [View, string, string][] = [
  ["problems", "Problems", "Browse all problems"],
  ["studio", "Code", "The coding studio"],
  ["learnings", "Learnings", "Your progress, mistakes and run history"],
];

/** The app bar: brand and page navigation, the same on every page. */
export function Toolbar() {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  return (
    <div className="toolbar">
      <div className="brand">
        <span className="brand-mark">
          <i style={{ height: 8 }} />
          <i style={{ height: 14 }} />
          <i style={{ height: 18, background: "#f43f5e" }} />
          <i style={{ height: 11 }} />
        </span>
        <span>
          Why<b>Did</b>It<span className="brand-break">Break{joiner()}</span>
        </span>
      </div>
      <nav className="nav">
        {NAV.map(([v, label, title]) => (
          <button key={v} className={view === v ? "on" : ""} onClick={() => setView(v)} title={title}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {ICON[v]}
            </svg>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

/** The studio's page header: what you're working on and the actions for it. */
export function StudioHeader() {
  const s = useStore();
  const p = s.problem;
  const row = p ? s.progress[p.id] : undefined;
  const cases = p ? (s.submitRes && !s.submitRes.fatal ? p.total : p.cases.length) : 0;
  return (
    <header className="studio-head">
      <button className="icon-btn" title={s.showPanel ? "Hide the side panel" : "Show the side panel"} onClick={s.togglePanel}>
        ☰
      </button>
      <div className="sh-info">
        <div className="sh-title">
          <button className="link sh-crumb" onClick={() => s.setView("problems")} title="Browse problems (pauses the clock)">
            Problems /
          </button>
          <h1>{p ? p.title : "Playground"}</h1>
          {row?.status === "solved" && <span className="pd-solved">✓ Solved</span>}
        </div>
        <div className="sh-meta">
          {p ? (
            <>
              <span className="sh-level">
                {LEVEL_ICON[p.level]} {p.level}
                {p.topic && <> · {p.topic.replace(/-/g, " ")}</>}
              </span>
              <span title="Active time counts only while you're working in this tab">
                ⏱ {duration((row?.active_seconds ?? 0) + s.pendingActive)} active
                {row?.seconds_to_solve != null && <> · solved in {duration(row.seconds_to_solve)}</>}
              </span>
              {row && (row.runs > 0 || row.submits > 0) && (
                <span>
                  {row.runs} run{row.runs === 1 ? "" : "s"} · {row.submits} submit{row.submits === 1 ? "" : "s"}
                </span>
              )}
            </>
          ) : (
            <span>Run any Python and watch it step by step. Not judged, not timed.</span>
          )}
        </div>
        {p && s.accepted.some((a) => a.time) && <AcceptedComplexity />}
        {p && <ProblemTags problemId={p.id} />}
        {p && <StruggleHint problemId={p.id} />}
      </div>
      <div className="sh-actions">
        {p && (
          <select className="speed" value={s.testIndex} onChange={(e) => s.setTest(Number(e.target.value))} title="Which test Run traces">
            {Array.from({ length: cases }, (_, k) => (
              <option key={k} value={k}>
                test {k + 1}
              </option>
            ))}
            {s.testIndex >= cases && <option value={s.testIndex}>test {s.testIndex + 1}</option>}
            <option value={-1}>my input</option>
          </select>
        )}
        <button className="run-btn" onClick={s.run} disabled={s.running} title="Run (Ctrl/⌘ + Enter)">
          {s.running ? <span className="spinner small" /> : "▶"} Run
        </button>
        {p && (
          <button className="submit-btn" onClick={s.submit} disabled={s.submitting || s.running || !!s.viewing} title="Check every test">
            {s.submitting ? <span className="spinner small" /> : "✔"} Submit
          </button>
        )}
      </div>
    </header>
  );
}

/** Playback controls; sits at the left of the timeline. */
export function Playbar() {
  const s = useStore();
  const n = s.res?.steps.length ?? 0;
  const err = s.res?.error;
  return (
    <div className="playbar">
      <div className="transport">
        <button onClick={() => s.setStep(0)} disabled={!n} title="First step (Home)">⏮</button>
        <button onClick={() => s.stepBy(-1)} disabled={!n} title="Back (←)">◀</button>
        <button className="play" onClick={s.togglePlay} disabled={!n} title="Play / pause (Space)">
          {s.playing ? "⏸" : "⏵"}
        </button>
        <button onClick={() => s.stepBy(1)} disabled={!n} title="Forward (→)">▶</button>
        <button onClick={() => s.setStep(n - 1)} disabled={!n} title="Last step (End)">⏭</button>
      </div>
      <span className="stepcount">{n ? `step ${s.step + 1} / ${n}` : "no trace yet"}</span>
      <select className="speed" value={s.speed} onChange={(e) => s.setSpeed(Number(e.target.value))} title="Playback speed">
        {SPEEDS.map(([l, ms]) => (
          <option key={ms} value={ms}>
            {l}
          </option>
        ))}
      </select>
      {err && err.step !== undefined && (
        <button className="crash-btn" onClick={() => s.setStep(err.step!)}>
          💥 jump to crash
        </button>
      )}
      {s.dirty && s.res && <span className="stale">changed — run again</span>}
    </div>
  );
}
