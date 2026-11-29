import { useStore } from "../store";

/** Shown over the editor when a solved problem was opened fresh: the old answer stays out of sight
 * unless asked for, so a later attempt (say, to practise new syntax) isn't spoiled by a peek. */
export function SolvedBanner() {
  const hidden = useStore((s) => s.hidden);
  const viewing = useStore((s) => s.viewing);
  const replay = useStore((s) => s.replay);
  const dismiss = useStore((s) => s.dismissHidden);
  if (!hidden || viewing) return null;
  const on = new Date(hidden.at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  return (
    <div className="solved-banner">
      <span>
        ✓ Solved {on}. Your accepted code is hidden so you can retry from scratch.
      </span>
      <span className="sb-actions">
        <button onClick={() => replay(hidden.runId)} title="Opens it read-only; your new attempt stays as it is">
          Show my accepted code
        </button>
        <button className="sb-x" onClick={dismiss} title="Hide this message (the code stays hidden)">
          ✕
        </button>
      </span>
    </div>
  );
}
