import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../store";
import type { JournalEntry, Learnings as L, MistakeGroup, RunRecord } from "../types";
import { diffLines, hunks } from "../diff";
import { duration, joiner, when } from "../format";
import { md } from "./ErrorCard";
import { resetProblemPrompt } from "./Problems";

const STATUS_ICON: Record<string, string> = { pass: "✓", wrong: "✗", error: "💥", timeout: "⏱" };

export function Learnings() {
  const [data, setData] = useState<L | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [cat, setCat] = useState<string | null>(null);
  const progress = useStore((s) => s.progress); // refetch after resets

  const load = () =>
    fetch("/api/learnings")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Server returned ${r.status}`))))
      .then(setData, (e: Error) => setErr(e.message));
  useEffect(() => {
    load();
  }, [progress]);

  if (err) return <div className="learn"><div className="viz-hero bad">Couldn't load your history: {err}</div></div>;
  if (!data) return <div className="learn"><div className="viz-hero"><div className="spinner" /></div></div>;
  const empty = data.overview.attempted === 0;

  return (
    <div className="learn">
      <div className="learn-inner">
        <header className="learn-head">
          <h1>Your learnings</h1>
          <div className="learn-actions">
            <button className="ghost-btn" disabled={empty} onClick={() => download(data)}>⬇ Download as Markdown</button>
            <button className="ghost-btn danger" disabled={empty} onClick={() => resetProblemPrompt(null)}>Reset all progress…</button>
          </div>
        </header>
        {empty ? (
          <div className="learn-empty">
            Nothing recorded yet. Open a problem, Run and Submit: every attempt, what broke, and how long you actively
            worked on it are saved here, on this machine.
          </div>
        ) : (
          <>
            <Overview data={data} />
            <TaggedProblems tags={data.tags ?? {}} />
            <Mistakes groups={data.mistakes} onPick={setCat} picked={cat} />
            <Journal entries={data.journal} />
            <RunLog log={data.log} category={cat} onClear={() => setCat(null)} categories={data.categories} />
          </>
        )}
        <p className="muted small learn-foot">
          Stored locally in <code>{data.db_path}</code>. It survives rebuilds; nothing is sent anywhere.
        </p>
      </div>
    </div>
  );
}

function Overview({ data }: { data: L }) {
  const o = data.overview;
  return (
    <section className="learn-sec">
      <div className="stat-row">
        <Stat v={`${o.solved} / ${o.total}`} l="solved" />
        <Stat v={String(o.attempted)} l="attempted" />
        <Stat v={duration(o.active_seconds)} l="active time" />
        <Stat v={o.median_seconds_to_solve != null ? duration(o.median_seconds_to_solve) : "—"} l="median time to solve" />
        <Stat v={String(o.first_try)} l="solved on 1st submit" />
        <Stat v={`${o.runs} / ${o.submits}`} l="runs / submits" />
      </div>
      <ActivityGrid daily={o.daily} />
    </section>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** GitHub-style year of squares: one column per week (Sun..Sat), darker = more active minutes. */
function ActivityGrid({ daily }: { daily: L["overview"]["daily"] }) {
  // shade by quartiles of the active days, so a few long days don't wash the rest out
  const busy = daily.map((d) => d.minutes).filter((m) => m > 0).sort((a, b) => a - b);
  const q = (f: number) => busy[Math.min(busy.length - 1, Math.floor(f * busy.length))] ?? 0;
  const cuts = [q(0.25), q(0.5), q(0.75)];
  const level = (d: { minutes: number; runs: number }) =>
    d.minutes <= 0 ? (d.runs > 0 ? 1 : 0) : 1 + cuts.filter((c) => d.minutes > c).length;
  const weeks: (typeof daily)[] = [];
  daily.forEach((d, k) => (k % 7 === 0 ? weeks.push([d]) : weeks[weeks.length - 1].push(d)));
  const total = daily.reduce((a, d) => a + d.minutes, 0);
  const activeDays = daily.filter((d) => d.minutes > 0 || d.runs > 0).length;
  const parse = (day: string) => new Date(`${day}T00:00:00`);
  const boxRef = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // on narrow screens start at today, like GitHub
    if (scrollRef.current) scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
  }, [daily.length]);
  const label = (d: (typeof daily)[number]) =>
    `${d.minutes > 0 ? `${fmtMin(d.minutes)} active` : "No active time"}${
      d.runs ? ` · ${d.runs} run${d.runs === 1 ? "" : "s"}` : ""
    } on ${parse(d.day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}`;
  const show = (e: React.MouseEvent<HTMLElement>, d: (typeof daily)[number]) => {
    const box = boxRef.current?.getBoundingClientRect();
    const r = e.currentTarget.getBoundingClientRect();
    if (box) setTip({ text: label(d), x: r.left + r.width / 2 - box.left, y: r.top - box.top });
  };

  return (
    <div className="heat" ref={boxRef} onMouseLeave={() => setTip(null)}>
      <div className="heat-head">
        <b>{duration(Math.round(total * 60))}</b> of active time on <b>{activeDays}</b> day{activeDays === 1 ? "" : "s"} in
        the last year
      </div>
      <div className="heat-scroll" ref={scrollRef} onScroll={() => setTip(null)}>
        <div className="heat-grid" style={{ gridTemplateColumns: `28px repeat(${weeks.length}, 11px)` }}>
          <span />
          {weeks.map((w, k) => {
            const m = parse(w[0].day).getMonth();
            const first = k === 0 || parse(weeks[k - 1][0].day).getMonth() !== m;
            return (
              <span key={k} className="heat-month">
                {first && k < weeks.length - 2 && (k > 0 || parse(weeks[Math.min(3, weeks.length - 1)][0].day).getMonth() === m)
                  ? MONTHS[m] // (the first column only if its month lasts long enough not to collide with the next label)
                  : ""}
              </span>
            );
          })}
          <div className="heat-days">
            <span />
            <span>Mon</span>
            <span />
            <span>Wed</span>
            <span />
            <span>Fri</span>
            <span />
          </div>
          {weeks.map((w, k) => (
            <div key={k} className="heat-week">
              {w.map((d) => (
                <span
                  key={d.day}
                  className={`heat-cell l${level(d)}`}
                  aria-label={label(d)}
                  onMouseEnter={(e) => show(e, d)}
                  onMouseLeave={() => setTip(null)}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="heat-legend muted small">
        Less
        {[0, 1, 2, 3, 4].map((l) => (
          <span key={l} className={`heat-cell l${l}`} />
        ))}
        More
      </div>
      {tip && (
        <div className="heat-tip" style={{ left: tip.x, top: tip.y }}>
          {tip.text}
        </div>
      )}
    </div>
  );
}

/** 0.4 -> "under a minute", 12.5 -> "13 min", 95 -> "1 h 35 min" */
function fmtMin(m: number) {
  if (m < 1) return "under a minute";
  const t = Math.round(m);
  return t < 60 ? `${t} min` : `${Math.floor(t / 60)} h${t % 60 ? ` ${t % 60} min` : ""}`;
}

function Stat({ v, l }: { v: string; l: string }) {
  return (
    <div className="stat">
      <div className="stat-v">{v}</div>
      <div className="stat-l">{l}</div>
    </div>
  );
}

/** The problems you tagged (revisit, struggled, ...), one block per tag. */
function TaggedProblems({ tags }: { tags: L["tags"] }) {
  const openProblem = useStore((s) => s.openProblem);
  const names = Object.keys(tags).sort((a, b) => tags[b].length - tags[a].length || a.localeCompare(b));
  return (
    <section className="learn-sec">
      <h2>Your tags</h2>
      {!names.length ? (
        <p className="muted">
          Nothing tagged yet. Use 🏷 Tag on a problem's header to mark ones to revisit or ones you struggled with.
        </p>
      ) : (
        <div className="tag-groups">
          {names.map((t) => (
            <div key={t} className="tag-group">
              <div className="tag-group-head">
                <span className="tag-chip">🏷 {t}</span> <span className="muted small">{tags[t].length}</span>
              </div>
              <div className="tag-group-list">
                {tags[t].map((p) => (
                  <button key={p.id} className="link" onClick={() => openProblem(p.id)}>
                    {p.status === "solved" ? "✓ " : ""}
                    {p.title}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Mistakes({ groups, onPick, picked }: { groups: MistakeGroup[]; onPick: (c: string | null) => void; picked: string | null }) {
  const replay = useStore((s) => s.replay);
  if (!groups.length) {
    return (
      <section className="learn-sec">
        <h2>Your recurring mistakes</h2>
        <p className="muted">No mistakes recorded. Either you're flawless or you haven't run anything yet.</p>
      </section>
    );
  }
  const max = groups[0].count;
  return (
    <section className="learn-sec">
      <h2>Your recurring mistakes</h2>
      <p className="muted small">Each failed attempt counts once (re-running the same code doesn't). Click one to see those runs in the log.</p>
      <div className="mistakes">
        {groups.map((g) => (
          <div key={g.category} className={`mistake ${picked === g.category ? "on" : ""}`}>
            <button className="mistake-head" onClick={() => onPick(picked === g.category ? null : g.category)}>
              <span className="mistake-title">{g.title}</span>
              {g.recent && <span className="tag warn" title="Happened in the last 7 days">still happening</span>}
              <span className="mistake-count">×{g.count}</span>
            </button>
            <div className="mistake-bar"><i style={{ width: `${(g.count / max) * 100}%` }} /></div>
            <div className="mistake-lesson">💡 {md(g.lesson)}</div>
            <div className="mistake-ex">
              {g.examples.slice(0, 2).map((e) => (
                <button key={e.run_id} className="ex-run" onClick={() => replay(e.run_id)} title="Replay this run in the visualizer">
                  <span className="muted small">{g.problems.find((p) => p.id === e.problem_id)?.title} · {when(e.created_at)}</span>
                  <span>{md(e.summary ?? "")}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function Journal({ entries }: { entries: JournalEntry[] }) {
  return (
    <section className="learn-sec">
      <h2>Problem journal</h2>
      <div className="journal">
        {entries.map((e) => (
          <JournalCard key={e.problem_id} e={e} />
        ))}
      </div>
    </section>
  );
}

function JournalCard({ e }: { e: JournalEntry }) {
  const { openProblem, replay } = useStore();
  const [open, setOpen] = useState(!!e.fix);
  return (
    <div className={`jcard ${e.status}`}>
      <div className="jhead">
        <span className={`p-mark ${e.status}`}>{e.status === "solved" ? "✓" : "●"}</span>
        <button className="jtitle" onClick={() => openProblem(e.problem_id)} title="Open this problem">{e.title}</button>
        <span className="muted small">{e.level}</span>
        <span className="jstats">
          ⏱ {duration(e.active_seconds)}
          {e.seconds_to_solve != null && <> · solved in {duration(e.seconds_to_solve)}</>} · {e.runs} runs · {e.submits} submits
        </span>
        <button className="link dim" onClick={() => resetProblemPrompt(e.problem_id, e.title)}>reset…</button>
      </div>
      {e.accepted && e.accepted.some((a) => a.time) && (
        <div className="jcx">
          Accepted:{" "}
          {e.accepted.map((a, k) => (
            <span key={a.run_id}>
              {k > 0 && " → "}
              <b>{a.time}</b>
              <span className="muted"> / {a.space}</span>
              {a.optimal && " ✓"}
            </span>
          ))}
        </div>
      )}
      <div className="dots">
        {e.timeline.map((t) => (
          <button
            key={t.id}
            className={`dot ${t.kind === "watch" ? "watch" : t.status} ${t.kind}`}
            title={`${t.kind} · ${when(t.created_at)}${t.summary ? ` — ${t.summary.replace(/`/g, "")}` : ""}${t.kind === "watch" ? "" : "\n(click to replay)"}`}
            onClick={() => t.kind !== "watch" && replay(t.id)}
          >
            {t.kind === "watch" ? "👁" : t.kind === "submit" ? "S" : ""}
          </button>
        ))}
      </div>
      {e.mistakes.length > 0 && <div className="jtags">{e.mistakes.map((m) => <span key={m} className="tag">{m}</span>)}</div>}
      {e.fix && (
        <div className="fix">
          <button className="fix-toggle" onClick={() => setOpen(!open)}>
            {open ? "▾" : "▸"} What fixed it
          </button>
          {open && (
            <>
              {e.fix.summary && (
                <div className="fix-why">
                  <b>Before:</b> {md(e.fix.summary)}
                </div>
              )}
              <Diff before={e.fix.before} after={e.fix.after} />
              <div className="row-btns">
                <button className="link" onClick={() => replay(e.fix!.before_run)}>⏪ replay the broken version</button>
                <button className="link" onClick={() => replay(e.fix!.after_run)}>▶ replay the fix</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Diff({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => hunks(diffLines(before, after)), [before, after]);
  if (!lines.some((l) => l && l.t !== "same")) return <div className="muted small">No code change (it passed on a re-submit).</div>;
  return (
    <pre className="diff-view">
      {lines.map((l, k) =>
        l === null ? (
          <div key={k} className="d-gap">⋯</div>
        ) : (
          <div key={k} className={`d-${l.t}`}>
            <span className="d-sign">{l.t === "add" ? "+" : l.t === "del" ? "−" : " "}</span>
            {l.text || " "}
          </div>
        ),
      )}
    </pre>
  );
}

function RunLog({ log, category, onClear, categories }: { log: RunRecord[]; category: string | null; onClear: () => void; categories: L["categories"] }) {
  const { replay, restore } = useStore();
  const [status, setStatus] = useState("all");
  const [problem, setProblem] = useState("all");
  const problems = useMemo(() => [...new Map(log.map((r) => [r.problem_id, r.title_problem ?? r.problem_id])).entries()], [log]);
  const rows = log.filter(
    (r) =>
      (status === "all" || (status === "failed" ? r.status !== "pass" && r.kind !== "watch" : r.status === status)) &&
      (problem === "all" || r.problem_id === problem) &&
      (!category || r.category === category),
  );
  return (
    <section className="learn-sec">
      <h2>Run log</h2>
      <div className="log-filters">
        <select className="speed" value={problem} onChange={(e) => setProblem(e.target.value)}>
          <option value="all">all problems</option>
          {problems.map(([id, t]) => (
            <option key={id} value={id}>{t}</option>
          ))}
        </select>
        <select className="speed" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="all">all results</option>
          <option value="failed">failed only</option>
          <option value="pass">passed</option>
          <option value="wrong">wrong answer</option>
          <option value="error">crashed</option>
          <option value="timeout">too slow</option>
        </select>
        {category && (
          <button className="tag on" onClick={onClear}>{categories[category]?.title ?? category} ✕</button>
        )}
        <span className="muted small">{rows.length} of {log.length}</span>
      </div>
      <table className="runlog">
        <thead>
          <tr>
            <th>when</th>
            <th>problem</th>
            <th>kind</th>
            <th>result</th>
            <th>what went wrong</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={r.kind === "watch" ? "watch" : r.status}>
              <td className="nowrap muted">{when(r.created_at)}</td>
              <td className="nowrap">{r.title_problem}</td>
              <td className="muted">{r.kind}{r.kind === "run" && r.test_index != null ? ` · test ${r.test_index + 1}` : r.custom_input != null ? " · custom" : ""}</td>
              <td className={`nowrap res-${r.status}`}>
                {r.kind === "watch" ? "👁 watched" : `${STATUS_ICON[r.status]} ${r.status}`}
                {r.kind === "submit" && r.total ? ` (${r.passed}/${r.total})` : ""}
              </td>
              <td>
                {r.category && <span className="tag">{categories[r.category]?.title ?? r.category}</span>}{" "}
                {r.summary && md(r.summary)}
                {r.line ? <span className="muted small"> · line {r.line}</span> : null}
              </td>
              <td className="nowrap">
                {r.kind !== "watch" && (
                  <>
                    <button className="link" onClick={() => replay(r.id)}>replay</button>{" "}
                    <button className="link dim" onClick={() => window.confirm("Replace your current code for this problem with this run's code?") && restore(r.id)}>restore</button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function download(data: L) {
  const o = data.overview;
  const out: string[] = [
    `# WhyDidItBreak${joiner()} learnings`,
    "",
    `Exported ${new Date().toLocaleString()}.`,
    "",
    `- Solved **${o.solved} / ${o.total}**, attempted ${o.attempted}`,
    `- Active time ${duration(o.active_seconds)}; median time to solve ${o.median_seconds_to_solve != null ? duration(o.median_seconds_to_solve) : "—"}`,
    `- Solved on the first submit: ${o.first_try}; streak: ${o.streak} day(s)`,
    "",
    "## Recurring mistakes",
    "",
  ];
  for (const g of data.mistakes) {
    out.push(`### ${g.title} (×${g.count})`, "", `> ${g.lesson}`, "", `Problems: ${g.problems.map((p) => p.title).join(", ")}`, "");
    for (const e of g.examples) out.push(`- ${e.summary ?? ""}${e.line ? ` (line ${e.line})` : ""}`);
    out.push("");
  }
  const tagNames = Object.keys(data.tags ?? {}).sort();
  if (tagNames.length) {
    out.push("## Your tags", "");
    for (const t of tagNames)
      out.push(`- **${t}**: ${data.tags[t].map((p) => `${p.status === "solved" ? "✅ " : ""}${p.title}`).join(", ")}`);
    out.push("");
  }
  out.push("## Problem journal", "");
  for (const e of data.journal) {
    out.push(
      `### ${e.status === "solved" ? "✅" : "⏳"} ${e.title}`,
      "",
      `Active ${duration(e.active_seconds)}${e.seconds_to_solve != null ? `, solved in ${duration(e.seconds_to_solve)}` : ""}; ${e.runs} runs, ${e.submits} submits.`,
      "",
    );
    if (e.mistakes.length) out.push(`Mistakes: ${e.mistakes.join(", ")}`, "");
    if (e.accepted?.some((a) => a.time))
      out.push(`Accepted solutions: ${e.accepted.map((a) => `${a.time} time / ${a.space} space${a.optimal ? " (optimal)" : ""}`).join(" → ")}`, "");
    if (e.fix) {
      out.push(`What went wrong: ${e.fix.summary ?? e.fix.title ?? ""}`, "", "```diff");
      for (const l of hunks(diffLines(e.fix.before, e.fix.after))) out.push(l === null ? "…" : `${l.t === "add" ? "+" : l.t === "del" ? "-" : " "} ${l.text}`);
      out.push("```", "");
    }
  }
  const blob = new Blob([out.join("\n")], { type: "text/markdown" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `whydidbreak-learnings-${new Date().toLocaleDateString("en-CA")}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
