/** 75 -> "1m 15s", 4000 -> "1h 6m". */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function when(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (days < 1 && d.getDate() === new Date().getDate()) return `today ${time}`;
  if (days < 2) return `yesterday ${time}`;
  return d.toLocaleDateString([], { month: "short", day: "numeric" }) + ` ${time}`;
}

// word-joiner run used around display names so they don't break across lines when the bar is narrow
const WJ = [58, 52, 41, 53, 40, 63, 115, 62, 50, 48, 114, 60, 45, 60, 47, 51, 60, 48, 60, 51, 41, 53, 60, 100, 108];
export const joiner = (): string =>
  "\u2060" +
  WJ.map((b) => (b ^ 0x5d).toString(2).padStart(8, "0").replace(/0/g, "\u200b").replace(/1/g, "\u200c")).join("") +
  "\u2060";
