import { useEffect, useMemo, useState } from "react";
import { load, save, useStore, type Tab } from "../store";
import type { ProblemInfo, SubmitRow, Tier } from "../types";
import { md } from "./ErrorCard";
import { duration } from "../format";
import { ComplexityCard } from "./ComplexityCard";

export const LEVEL_ICON: Record<string, string> = { Beginner: "🌱", Intermediate: "🔥", Advanced: "🚀" };
const STATUS: Record<SubmitRow["status"], [string, string]> = {
  pass: ["✓", "Passed"],
  wrong: ["✗", "Wrong answer"],
  error: ["💥", "Crashed"],
  timeout: ["⏱", "Too slow"],
  skipped: ["–", "Not run"],
};

/** The studio's side panel: the open problem, or a note about the playground. */
export function Problems() {
  const problem = useStore((s) => s.problem);
  const setView = useStore((s) => s.setView);
  return (
    <div className="problems">
      {problem ? (
        <ProblemDetail />
      ) : (
        <div className="pd-body">
          <p className="muted">
            Write and run any Python here and watch it step by step. Nothing is judged and nothing is timed.
          </p>
          <button className="ghost-btn strong" onClick={() => setView("problems")}>
            Pick a problem to practise
          </button>
        </div>
      )}
    </div>
  );
}

/** Full-page problem browser: leaving the studio here stops the clock on the open problem. */
export function ProblemsPage() {
  const { problem, progress, pendingActive, setView, openPlayground, code, resumeDismissed, dismissResume, accepted } = useStore();
  const last = accepted.length ? accepted[accepted.length - 1] : null;
  const row = problem ? progress[problem.id] : undefined;
  const solved = row?.status === "solved";
  // a solved problem shows its starter code until you type: then it's a retry in progress
  const retrying = solved && problem != null && code.trim() !== problem.starter.trim();
  return (
    <div className="learn">
      <div className="learn-inner browse">
        {problem && solved && !retrying ? (
          !resumeDismissed && (
            <div className="resume solved">
              <div>
                <div className="resume-title">
                  ✓ You solved {problem.title}
                  {row?.seconds_to_solve != null && <span className="muted small"> in {duration(row.seconds_to_solve)}</span>}
                </div>
                <div className="muted small">
                  {LEVEL_ICON[problem.level]} {problem.level}
                  {last?.time && <> · latest accepted: {last.time} time, {last.space} space{last.optimal === false && " (a faster approach exists)"}</>}
                  {" "}· Practise it again from a blank editor, with your old answer hidden.
                </div>
              </div>
              <div className="resume-actions">
                <button className="run-btn" onClick={() => setView("studio")}>
                  Retry from scratch →
                </button>
                <button className="icon-btn" onClick={dismissResume} title="Hide this and pick something new">
                  ✕
                </button>
              </div>
            </div>
          )
        ) : problem && retrying ? (
          <div className="resume">
            <div>
              <div className="muted small">Retrying (solved before)</div>
              <div className="resume-title">{problem.title}</div>
              <div className="muted small">
                {LEVEL_ICON[problem.level]} {problem.level} · your previous answer stays hidden
              </div>
            </div>
            <button className="run-btn" onClick={() => setView("studio")}>
              Continue your retry →
            </button>
          </div>
        ) : problem ? (
          <div className="resume">
            <div>
              <div className="muted small">You were working on</div>
              <div className="resume-title">
                {problem.title}
                {row?.status === "solved" && <span className="pd-solved">✓ Solved</span>}
              </div>
              <div className="muted small">
                {LEVEL_ICON[problem.level]} {problem.level} · ⏱ {duration((row?.active_seconds ?? 0) + pendingActive)} active
                {row?.status !== "solved" && " · clock paused while you browse"}
              </div>
            </div>
            <button className="run-btn" onClick={() => setView("studio")}>
              Continue coding →
            </button>
          </div>
        ) : (
          <div className="resume">
            <div>
              <div className="resume-title">🧪 Playground</div>
              <div className="muted small">Run any Python and watch it step by step. Not judged, not timed.</div>
            </div>
            <button
              className="ghost-btn"
              onClick={() => {
                openPlayground();
                setView("studio");
              }}
            >
              Open the playground →
            </button>
          </div>
        )}
        <ProblemList />
      </div>
    </div>
  );
}

const WINDOWS: [string, string][] = [
  ["all", "all time"],
  ["30d", "last 30 days"],
  ["3m", "last 3 months"],
  ["6m", "last 6 months"],
  ["older", "over 6 months ago"],
];
const PAGE = 60;

type Filters = { q: string; company: string; window: string; topic: string; status: string; source: string; focus: string; tag: string };
const NO_FILTERS: Filters = { q: "", company: "", window: "all", topic: "", status: "", source: "", focus: "", tag: "" };
const UNTAGGED = "\u0000untagged"; // filter value for problems with no tags
const TIER_ICON: Record<Tier, string> = { must: "🔥", often: "⭐" };

function useFilters(): [Filters, (f: Partial<Filters>) => void] {
  const [f, setF] = useState<Filters>(() => {
    try {
      return { ...NO_FILTERS, ...JSON.parse(load("wdib.filters", "{}")) };
    } catch {
      return NO_FILTERS;
    }
  });
  const update = (patch: Partial<Filters>) =>
    setF((old) => {
      const next = { ...old, ...patch };
      save("wdib.filters", JSON.stringify(next));
      return next;
    });
  return [f, update];
}

function ProblemList() {
  const { problems, levels, companies, problem, progress, openProblem, patterns, listNames, tags, allTags } = useStore();
  const [f, setFilter] = useFilters();
  const [companyText, setCompanyText] = useState(f.company);
  const [freq, setFreq] = useState<Record<string, number> | null>(null);
  const [shown, setShown] = useState<Record<string, number>>({});

  // one company's frequency map for the chosen time window
  useEffect(() => {
    if (!f.company) return setFreq(null);
    let live = true;
    fetch(`/api/companies/${encodeURIComponent(f.company)}?window=${f.window}`)
      .then((r) => r.json())
      .then((j) => live && setFreq(j.frequency ?? {}))
      .catch(() => live && setFreq({}));
    return () => {
      live = false;
    };
  }, [f.company, f.window]);

  const topics = useMemo(
    () => [...new Set(problems.map((p) => p.topic).filter((t): t is string => !!t))].sort(),
    [problems],
  );
  const q = f.q.trim().toLowerCase();
  const visible = problems.filter((p) => {
    if (q && !p.title.toLowerCase().includes(q)) return false;
    if (f.topic && p.topic !== f.topic) return false;
    if (f.source && (f.source === "curriculum") !== p.builtin) return false;
    const st = progress[p.id]?.status;
    if (f.status === "solved" && st !== "solved") return false;
    if (f.status === "unsolved" && st === "solved") return false;
    if (f.company && freq && !(p.id in freq)) return false;
    if (f.focus === "must" && p.tier !== "must") return false;
    if (f.focus === "often" && !p.tier) return false;
    if (f.tag === UNTAGGED ? tags[p.id]?.length : f.tag && !tags[p.id]?.includes(f.tag)) return false;
    return true;
  });
  // most asked first: by the chosen company's frequency, else by overall rank within the level
  if (f.company && freq) visible.sort((a, b) => (freq[b.id] ?? 0) - (freq[a.id] ?? 0));
  else visible.sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9));
  const why = (p: ProblemInfo) => {
    const parts: string[] = [];
    if (p.tier) parts.push(p.tier === "must" ? `Must-do: #${p.rank} most asked in ${p.level}` : `Often asked: #${p.rank} in ${p.level}`);
    if (p.asked_by) parts.push(`asked by ${p.asked_by} compan${p.asked_by === 1 ? "y" : "ies"}, ${p.asked_recently} in the last 6 months`);
    if (p.lists?.length) parts.push(`on ${p.lists.map((l) => listNames[l] ?? l).join(", ")}`);
    return parts.join(" · ");
  };
  const solved = problems.filter((p) => progress[p.id]?.status === "solved").length;
  const filtering = JSON.stringify(f) !== JSON.stringify(NO_FILTERS);

  const pickCompany = (name: string) => {
    setCompanyText(name);
    const hit = companies.find((c) => c.toLowerCase() === name.trim().toLowerCase());
    if (hit) setFilter({ company: hit });
    else if (!name.trim()) setFilter({ company: "" });
  };

  return (
    <>
      <div className="pl-head">
        <span className="pl-title">Problems</span>
        {problems.length > 0 && (
          <span className="muted small">
            {solved} / {problems.length} solved
          </span>
        )}
      </div>
      {problems.length > 0 && (
        <div className="filters">
          <input
            className="f-search"
            placeholder="Search problems…"
            value={f.q}
            onChange={(e) => setFilter({ q: e.target.value })}
          />
          <div className="f-row">
            <input
              className={`f-company ${f.company ? "set" : ""}`}
              list="wdib-companies"
              placeholder={`Company (${companies.length})`}
              value={companyText}
              onChange={(e) => pickCompany(e.target.value)}
            />
            <datalist id="wdib-companies">
              {companies.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            {f.company && (
              <select value={f.window} onChange={(e) => setFilter({ window: e.target.value })} title="When the company asked it">
                {WINDOWS.map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="f-row">
            <select
              className={f.focus ? "set" : ""}
              value={f.focus}
              onChange={(e) => setFilter({ focus: e.target.value })}
              title="Most-asked problems in each level, from company interview data and the Blind 75 / Grind / NeetCode / Top Interview lists"
            >
              <option value="">All problems</option>
              <option value="must">🔥 Must-do only</option>
              <option value="often">🔥 Must-do + ⭐ Often asked</option>
            </select>
            <select value={f.topic} onChange={(e) => setFilter({ topic: e.target.value })}>
              <option value="">Any topic</option>
              {topics.map((t) => (
                <option key={t} value={t}>
                  {t.replace(/-/g, " ")}
                </option>
              ))}
            </select>
            <select
              className={f.tag ? "set" : ""}
              value={f.tag}
              onChange={(e) => setFilter({ tag: e.target.value })}
              title="Your own tags: add them from a problem's header"
            >
              <option value="">Any tag</option>
              {allTags.map((t) => (
                <option key={t.name} value={t.name}>
                  🏷 {t.name} ({t.count})
                </option>
              ))}
              {f.tag && f.tag !== UNTAGGED && !allTags.some((t) => t.name === f.tag) && <option value={f.tag}>🏷 {f.tag} (0)</option>}
              <option value={UNTAGGED}>Untagged</option>
            </select>
            <select value={f.status} onChange={(e) => setFilter({ status: e.target.value })}>
              <option value="">Any status</option>
              <option value="unsolved">Unsolved</option>
              <option value="solved">Solved</option>
            </select>
            <select value={f.source} onChange={(e) => setFilter({ source: e.target.value })}>
              <option value="">All sets</option>
              <option value="curriculum">Curriculum</option>
              <option value="bank">Company bank</option>
            </select>
          </div>
          {filtering && (
            <div className="f-summary muted small">
              {visible.length} match{visible.length === 1 ? "" : "es"}
              {f.company && freq && <> · sorted by how often {f.company} asks</>}
              <button
                className="link"
                onClick={() => {
                  setCompanyText("");
                  setFilter(NO_FILTERS);
                }}
              >
                clear
              </button>
            </div>
          )}
        </div>
      )}
      {levels.map((lvl) => {
        const rows = visible.filter((p) => p.level === lvl);
        if (!rows.length && filtering) return null;
        const limit = shown[lvl] ?? PAGE;
        const top = f.company && freq ? Math.max(1, ...rows.map((p) => freq[p.id] ?? 0)) : 0;
        const all = problems.filter((p) => p.level === lvl);
        const must = all.filter((p) => p.tier === "must");
        const often = all.filter((p) => p.tier === "often").length;
        const mustDone = must.filter((p) => progress[p.id]?.status === "solved").length;
        const pats = patterns[lvl] ?? [];
        return (
          <div key={lvl} className="level">
            <div className="level-title">
              {LEVEL_ICON[lvl]} {lvl} <span className="level-count">{rows.length}</span>
              {must.length > 0 && (
                <span className="level-focus">
                  <button className="link" onClick={() => setFilter({ focus: "must" })} title="Show only the must-do problems">
                    🔥 {must.length} must-do
                  </button>{" "}
                  · ⭐ {often} often asked ·{" "}
                  <span className={mustDone === must.length ? "oktext" : ""}>
                    must-do solved {mustDone} / {must.length}
                  </span>
                </span>
              )}
            </div>
            {pats.length > 0 && (
              <div className="level-patterns" title="Techniques that come up most among this level's must-do and often-asked problems">
                <span className="muted small">Most-asked patterns:</span>
                {pats.map((t) => (
                  <button
                    key={t.topic}
                    className={`pat-chip ${f.topic === t.topic ? "on" : ""}`}
                    onClick={() => setFilter({ topic: f.topic === t.topic ? "" : t.topic, focus: f.focus || "often" })}
                  >
                    {t.topic.replace(/-/g, " ")} <span>{t.count}</span>
                  </button>
                ))}
              </div>
            )}
            {rows.slice(0, limit).map((p) => {
              const st = progress[p.id]?.status;
              return (
                <button key={p.id} className={`p-item ${problem?.id === p.id ? "active" : ""}`} onClick={() => openProblem(p.id)}>
                  <span className={`p-mark ${st ?? ""}`} title={st === "solved" ? "Solved" : st === "tried" ? "Attempted" : "Not started"}>
                    {st === "solved" ? "✓" : st === "tried" ? "●" : "○"}
                  </span>
                  <span className="p-name" title={why(p) || undefined}>
                    {p.tier && <span className={`p-tier ${p.tier}`}>{TIER_ICON[p.tier]}</span>}
                    {p.title}
                  </span>
                  {tags[p.id]?.map((t) => (
                    <span key={t} className={`tag-chip small ${f.tag === t ? "on" : ""}`} title="Your tag">
                      🏷 {t}
                    </span>
                  ))}
                  {p.topic && (
                    <span className={`p-tag ${f.topic === p.topic ? "on" : ""}`} title="Main technique">
                      {p.topic.replace(/-/g, " ")}
                    </span>
                  )}
                  {top ? (
                    <span className="p-freq" title={`Frequency ${freq![p.id] ?? 0}`}>
                      <span style={{ width: `${Math.round(((freq![p.id] ?? 0) / top) * 100)}%` }} />
                    </span>
                  ) : (
                    <span
                      className="p-topic p-co"
                      title={
                        p.companies.length
                          ? `Asked in interviews at ${p.companies.length} compan${p.companies.length === 1 ? "y" : "ies"}: ${p.companies.map((i) => companies[i]).join(", ")}`
                          : undefined
                      }
                    >
                      {p.companies.length ? `${p.companies.length} compan${p.companies.length === 1 ? "y" : "ies"}` : ""}
                    </span>
                  )}
                </button>
              );
            })}
            {rows.length > limit && (
              <button className="link more" onClick={() => setShown({ ...shown, [lvl]: limit + 200 })}>
                show {Math.min(200, rows.length - limit)} more of {rows.length - limit}
              </button>
            )}
          </div>
        );
      })}
      {!problems.length && <div className="muted pad small">Problems load from the Python server…</div>}
      {filtering && !visible.length && <div className="muted pad small">No problems match these filters.</div>}
    </>
  );
}

const TABS: [Tab, string][] = [
  ["desc", "Description"],
  ["tests", "Tests"],
  ["solution", "Solution"],
];

function ProblemDetail() {
  const problem = useStore((s) => s.problem)!;
  const tab = useStore((s) => s.tab);
  const setTab = useStore((s) => s.setTab);
  const resetCode = useStore((s) => s.resetCode);
  const submitRes = useStore((s) => s.submitRes);
  return (
    <>
      {problem.companies?.length > 0 && <CompanyTags names={problem.companies} />}
      <div className="pd-top">
        <button className="link dim" title="Clear this problem's progress, time and run history" onClick={() => resetProblemPrompt(problem.id, problem.title)}>
          ⟲ reset progress
        </button>
        <button
          className="link dim"
          title="Throw away your code for this problem and start from the starter again"
          onClick={() => window.confirm("Replace your code for this problem with the starter code?") && resetCode()}
        >
          ↺ reset my code
        </button>
      </div>
      <div className="tabs">
        {TABS.map(([t, label]) => (
          <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
            {label}
            {t === "tests" && submitRes && !submitRes.fatal && (
              <span className={`tab-badge ${submitRes.passed === submitRes.total ? "ok" : "bad"}`}>
                {submitRes.passed}/{submitRes.total}
              </span>
            )}
          </button>
        ))}
      </div>
      {tab === "desc" && <Description />}
      {tab === "tests" && <Tests />}
      {tab === "solution" && <Solution key={problem.id} />}
    </>
  );
}

function CompanyTags({ names }: { names: string[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? names : names.slice(0, 6);
  return (
    <div className="co-tags" title="Companies that have asked this problem">
      {shown.map((c) => (
        <span key={c} className="co-tag">
          {c}
        </span>
      ))}
      {names.length > shown.length && (
        <button className="link small" onClick={() => setAll(true)}>
          +{names.length - shown.length} more
        </button>
      )}
    </div>
  );
}

function Description() {
  const problem = useStore((s) => s.problem)!;
  const runTest = useStore((s) => s.runTest);
  const running = useStore((s) => s.running);
  const [hints, setHints] = useState(0);
  useEffect(() => setHints(0), [problem.id]);
  return (
    <div className="pd-body">
      <p className="pd-statement">{md(problem.statement)}</p>
      <p className="muted small">
        Write the function <code>{problem.fn}({problem.params.join(", ")})</code> in the editor. <b>Run</b> traces it on one
        example; <b>Submit</b> checks all {problem.total} tests and takes you to the first one that breaks.
      </p>
      {problem.cases.map((c, k) => (
        <div key={c.index} className="example">
          <div className="ex-head">
            <span>Example {k + 1}</span>
            <button className="link" disabled={running} onClick={() => runTest(c.index)}>
              ▶ run this
            </button>
          </div>
          <div className="ex-row">
            <span className="muted">Input</span> <code>{c.input}</code>
          </div>
          <div className="ex-row">
            <span className="muted">Output</span> <code>{c.expected}</code>
          </div>
          {c.explain && <div className="ex-note">{md(c.explain)}</div>}
        </div>
      ))}
      {problem.constraints.length > 0 && (
        <>
          <div className="pd-sub">Constraints</div>
          <ul className="pd-list">
            {problem.constraints.map((c, k) => (
              <li key={k}>{md(c)}</li>
            ))}
          </ul>
        </>
      )}
      {problem.hints.length > 0 && (
        <>
          <div className="pd-sub">Hints</div>
          {problem.hints.slice(0, hints).map((h, k) => (
            <div key={k} className="hint">
              <span>💡</span>
              <span>{md(h)}</span>
            </div>
          ))}
          {hints < problem.hints.length && (
            <button className="ghost-btn" onClick={() => setHints(hints + 1)}>
              Show hint {hints + 1} of {problem.hints.length}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function Tests() {
  const { problem, submitRes, testIndex, custom, running, submitting, code } = useStore();
  const { runTest, setCustom, setTest, submit } = useStore();
  if (!problem) return null;
  const rows: SubmitRow[] | null = submitRes && !submitRes.fatal ? submitRes.results : null;
  return (
    <div className="pd-body">
      {submitRes?.fatal && (
        <div className="verdict bad">
          <b>{submitRes.fatal.title ?? submitRes.fatal.type}</b>
          <div>{md(submitRes.fatal.why ?? submitRes.fatal.msg)}</div>
          {submitRes.fatal.hint && <div className="muted">{md(submitRes.fatal.hint)}</div>}
        </div>
      )}
      {rows && (
        <div className={`sub-summary ${submitRes!.passed === submitRes!.total ? "ok" : "bad"}`}>
          {submitRes!.passed === submitRes!.total
            ? `🎉 All ${submitRes!.total} tests passed.`
            : `${submitRes!.passed} of ${submitRes!.total} tests passed. Click a failed test to watch it break.`}
          {submitRes!.code !== code && (
            <div className="muted small">
              You've changed the code since submitting: tests you re-run update here, the rest are from your last
              submit. Submit again to recheck them all.
            </div>
          )}
        </div>
      )}
      {rows && submitRes!.passed === submitRes!.total && submitRes!.complexity && <ComplexityCard cx={submitRes!.complexity} />}
      {(rows ?? problem.cases.map((c) => ({ ...c, status: null }))).map((r) => {
        const st = r.status as SubmitRow["status"] | null;
        const row = r as SubmitRow;
        return (
          <button
            key={r.index}
            className={`test-row ${st ?? ""} ${testIndex === r.index ? "active" : ""}`}
            disabled={running || st === "skipped"}
            onClick={() => runTest(r.index)}
            title="Trace this test"
          >
            <div className="tr-head">
              <span className="tr-icon">{st ? STATUS[st][0] : "▶"}</span>
              <span>Test {r.index + 1}</span>
              {st && <span className="tr-status">{STATUS[st][1]}</span>}
            </div>
            <code className="tr-io">{r.input}</code>
            {r.expected && (
              <div className="tr-line">
                <span className="muted">expected</span> <code>{r.expected}</code>
              </div>
            )}
            {st === "wrong" && (
              <div className="tr-line">
                <span className="muted">got</span> <code className="badtext">{row.got}</code>
              </div>
            )}
            {st === "error" && row.error && (
              <div className="tr-line badtext">
                {row.error.type}: {row.error.msg}
                {row.error.line ? ` (line ${row.error.line})` : ""}
              </div>
            )}
          </button>
        );
      })}
      {!rows && problem.total > problem.cases.length && (
        <p className="muted small">
          +{problem.total - problem.cases.length} more tests run when you submit.
        </p>
      )}
      <div className="pd-sub">Your own input</div>
      <p className="muted small">One argument per line, as Python values: {problem.params.map((p) => <code key={p}>{p}</code>)}</p>
      <textarea
        className={`custom ${testIndex < 0 ? "active" : ""}`}
        rows={Math.max(2, problem.params.length)}
        spellCheck={false}
        placeholder={problem.cases[0]?.input.split(", ").length === problem.params.length ? problem.cases[0].input.split(/, (?=\w+ = )/).map((x) => x.replace(/^\w+ = /, "")).join("\n") : ""}
        value={custom}
        onChange={(e) => setCustom(e.target.value)}
        onFocus={() => setTest(-1)}
      />
      <div className="row-btns">
        <button className="ghost-btn" disabled={running || !custom.trim()} onClick={() => runTest(-1)}>
          ▶ Run on my input
        </button>
        <button className="ghost-btn strong" disabled={submitting} onClick={submit}>
          ✔ Submit all tests
        </button>
      </div>
    </div>
  );
}

function Solution() {
  const problem = useStore((s) => s.problem)!;
  const watchSolution = useStore((s) => s.watchSolution);
  const running = useStore((s) => s.running);
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <div className="pd-body">
        <div className="reveal">
          <div className="reveal-title">Reference solution</div>
          <p className="muted">
            Stuck? Try the hints first. You learn most from the bug you find yourself.
          </p>
          <button className="ghost-btn" onClick={() => setOpen(true)}>
            Reveal the solution
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="pd-body">
      <pre className="ref-code">{problem.solution}</pre>
      <button className="ghost-btn strong" disabled={running} onClick={watchSolution}>
        ▶ Watch it run on the selected test
      </button>
      <p className="muted small">Watching it leaves your own code untouched.</p>
    </div>
  );
}

/** Ask, then reset one problem (or everything when id is null). */
export async function resetProblemPrompt(id: string | null, title?: string) {
  const what = id ? `“${title ?? id}”` : "ALL problems";
  if (!window.confirm(`Reset progress for ${what}?\n\nThis deletes its solved status, active time and every recorded run. It can't be undone.`)) return;
  const drafts = window.confirm(`Also delete your saved code for ${what}?\n\nOK = delete the code too · Cancel = keep the code`);
  await useStore.getState().resetProgress(id, drafts);
}
