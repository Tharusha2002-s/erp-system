import { parseSignedFixed, subtract, toPlainString } from "@/lib/fixed-decimal";

/**
 * Pure helpers for the dashboard KPI cards: the comparison period, the change
 * against it, and the sparkline geometry. No data access: every figure comes
 * from the existing dashboard / finance calculations.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The same days of the previous month, for a fair "this month so far"
 * comparison: 1-28 Dec is compared with 1-28 Nov, never with all of November.
 * Clamped to the previous month's last day (31 Mar -> 1-28 Feb).
 */
export function sameDaysLastMonth(today: string): { from: string; to: string; label: string } {
  const [year, month, day] = today.split("-").map(Number);
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  const toDay = Math.min(day, lastDay);
  const name = MONTHS[prevMonth - 1];
  return {
    from: `${prevYear}-${pad(prevMonth)}-01`,
    to: `${prevYear}-${pad(prevMonth)}-${pad(toDay)}`,
    label: toDay === 1 ? `1 ${name}` : `1–${toDay} ${name}`,
  };
}

/** The calendar day before `day` (YYYY-MM-DD), for "today vs yesterday" (month and year ends included). */
export function previousDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  const d = new Date(Date.UTC(year, month - 1, date - 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export type Delta = {
  direction: "up" | "down" | "flat";
  /** "+12.5%" when the previous figure is above zero; otherwise null (a percentage of 0 or of a loss means nothing). */
  percent: string | null;
  /** Signed difference, exact ("1280.00", "-35.50"; scale 0 for counts). */
  change: string;
};

/** Change from `previous` to `current` (decimal strings; exact arithmetic). */
export function deltaOf(current: string, previous: string, scale = 2): Delta {
  const cur = parseSignedFixed(current, scale) ?? parseSignedFixed("0", scale)!;
  const prev = parseSignedFixed(previous, scale) ?? parseSignedFixed("0", scale)!;
  const diff = subtract(cur, prev);
  const direction = diff.units > 0n ? "up" : diff.units < 0n ? "down" : "flat";
  let percent: string | null = null;
  if (prev.units > 0n) {
    const p = (Number(diff.units) / Number(prev.units)) * 100;
    const size = Math.abs(p);
    const text = size >= 100 ? Math.round(size).toLocaleString("en") : size.toFixed(1);
    percent = direction === "flat" ? "0%" : `${p > 0 ? "+" : "−"}${text}%`;
  }
  return { direction, percent, change: toPlainString(diff) };
}

/** Whether a rise is good news: sales and profit up are, expenses up are not, purchases are neither. */
export type Polarity = "up-good" | "up-bad" | "neutral";
export type DeltaTone = "good" | "bad" | "neutral";

export function deltaTone(delta: Delta, polarity: Polarity): DeltaTone {
  if (delta.direction === "flat" || polarity === "neutral") return "neutral";
  const good = (delta.direction === "up") === (polarity === "up-good");
  return good ? "good" : "bad";
}

/**
 * Sparkline geometry in a 0-100 x 0-100 box (drawn stretched, with
 * non-scaling strokes): the line, the area under it, and where the last
 * point sits, as percentages. A flat or empty series draws along the bottom.
 */
export function sparkline(values: number[], inset = 8): { line: string; area: string; last: { x: number; y: number } } | null {
  if (values.length < 2) return null;
  const min = Math.min(0, ...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((v, i) => ({
    x: (i / (values.length - 1)) * 100,
    y: 100 - inset - ((v - min) / span) * (100 - 2 * inset),
  }));
  const r = (n: number) => Math.round(n * 100) / 100;
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${r(p.x)} ${r(p.y)}`).join(" ");
  const area = `${line} L100 100 L0 100 Z`;
  const last = points[points.length - 1];
  return { line, area, last: { x: r(last.x), y: r(last.y) } };
}
