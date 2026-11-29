import { useEffect, useRef, useState } from "react";
import { useStore } from "../store";

const STARTERS = ["revisit", "struggled"]; // offered until you've used them

/** The open problem's own tags, plus a 🏷 button to add or remove them (any name you like). */
export function ProblemTags({ problemId }: { problemId: string }) {
  const mine = useStore((s) => s.tags[problemId]) ?? [];
  const allTags = useStore((s) => s.allTags);
  const setTags = useStore((s) => s.setTags);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const save = async (next: string[]) => setErr(await setTags(problemId, next));
  const toggle = (t: string) => save(mine.includes(t) ? mine.filter((x) => x !== t) : [...mine, t]);
  const add = () => {
    const t = text.trim().toLowerCase().replace(/\s+/g, " ");
    if (!t) return;
    setText("");
    if (!mine.includes(t)) save([...mine, t]);
  };
  const choices = [...new Set([...allTags.map((t) => t.name), ...STARTERS, ...mine])];

  return (
    <div className="ptags" ref={box}>
      {mine.map((t) => (
        <span key={t} className="tag-chip">
          🏷 {t}
          <button className="tag-x" onClick={() => toggle(t)} title={`Remove “${t}”`} aria-label={`Remove tag ${t}`}>
            ×
          </button>
        </span>
      ))}
      <button className="tag-add" onClick={() => setOpen(!open)} title="Tag this problem to find it again later" aria-expanded={open}>
        🏷 {mine.length ? "Edit tags" : "Tag"}
      </button>
      {open && (
        <div className="tag-pop" role="dialog" aria-label="Tags for this problem">
          <div className="tag-pop-title">Tag this problem</div>
          <div className="tag-pop-chips">
            {choices.map((t) => (
              <button key={t} className={`tag-choice ${mine.includes(t) ? "on" : ""}`} onClick={() => toggle(t)}>
                {mine.includes(t) ? "✓ " : ""}
                {t}
              </button>
            ))}
          </div>
          <input
            className="tag-input"
            placeholder="New tag, then Enter (e.g. redo with dp)"
            maxLength={24}
            value={text}
            autoFocus
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
          />
          {err && <div className="tag-err">{err}</div>}
          <div className="muted small">Tags stay when you reset progress. Filter by them on the Problems page.</div>
        </div>
      )}
    </div>
  );
}

/** One-click suggestion after a clearly hard problem: nothing is tagged unless you say so. */
export function StruggleHint({ problemId }: { problemId: string }) {
  const show = useStore((s) => s.progress[problemId]?.suggest_struggled);
  const mine = useStore((s) => s.tags[problemId]) ?? [];
  const setTags = useStore((s) => s.setTags);
  const dismiss = useStore((s) => s.dismissStruggle);
  if (!show || mine.includes("struggled")) return null;
  return (
    <div className="struggle-hint">
      <span>
        This one took a few tries. Tag it <b>struggled</b> to revisit later?
      </span>
      <button onClick={() => setTags(problemId, [...mine, "struggled"])}>Tag it</button>
      <button className="link" onClick={() => dismiss(problemId)}>
        No thanks
      </button>
    </div>
  );
}
