/**
 * Reporting periods (Stage 10): presets resolved against the business day
 * ("today" in the business time zone), or a custom from/to. Pure.
 */

export const PERIOD_PRESETS = ["today", "yesterday", "this-week", "this-month", "last-month", "this-year", "custom"] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

export const PERIOD_LABEL: Record<PeriodPreset, string> = {
  today: "Today",
  yesterday: "Yesterday",
  "this-week": "This week",
  "this-month": "This month",
  "last-month": "Last month",
  "this-year": "This year",
  custom: "Custom",
};

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day (2026-02-30 is rejected: JavaScript would roll it into March, PostgreSQL would error). */
const valid = (d: string | undefined) => {
  if (!d || !DAY_RE.test(d)) return false;
  const t = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
};

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Monday of the week containing `day` (ISO weeks, as PostgreSQL date_trunc('week')). */
export function weekStart(day: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

export type Period = { preset: PeriodPreset; from: string; to: string };

/**
 * `preset` wins when given; a from/to pair without a preset is "custom";
 * nothing at all means this month. A custom range is ordered; it may reach into
 * the future (T133: future-dated records are allowed, so reports can show them).
 */
export function resolvePeriod(input: { preset?: string; from?: string; to?: string }, today: string): Period {
  const preset = (PERIOD_PRESETS as readonly string[]).includes(input.preset ?? "") ? (input.preset as PeriodPreset) : valid(input.from) || valid(input.to) ? "custom" : "this-month";
  const month = today.slice(0, 7);
  switch (preset) {
    case "today":
      return { preset, from: today, to: today };
    case "yesterday": {
      const y = addDays(today, -1);
      return { preset, from: y, to: y };
    }
    case "this-week":
      return { preset, from: weekStart(today), to: today };
    case "this-month":
      return { preset, from: `${month}-01`, to: today };
    case "last-month": {
      const lastDay = addDays(`${month}-01`, -1);
      return { preset, from: `${lastDay.slice(0, 7)}-01`, to: lastDay };
    }
    case "this-year":
      return { preset, from: `${today.slice(0, 4)}-01-01`, to: today };
    case "custom": {
      let from = valid(input.from) ? input.from! : `${month}-01`;
      let to = valid(input.to) ? input.to! : today;
      if (from > to) [from, to] = [to, from];
      return { preset, from, to };
    }
  }
}

export function daysIn(period: { from: string; to: string }): number {
  return Math.round((Date.parse(`${period.to}T00:00:00Z`) - Date.parse(`${period.from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** Trend buckets: days up to two months, then weeks up to ~6 months, then months. */
export function autoGrain(period: { from: string; to: string }): "day" | "week" | "month" {
  const n = daysIn(period);
  return n <= 62 ? "day" : n <= 190 ? "week" : "month";
}

/** Every bucket start between from and to, so empty days/weeks/months still appear as zero. */
export function buckets(period: { from: string; to: string }, grain: "day" | "week" | "month"): string[] {
  const out: string[] = [];
  if (grain === "month") {
    let y = Number(period.from.slice(0, 4));
    let m = Number(period.from.slice(5, 7));
    const end = period.to.slice(0, 7);
    for (;;) {
      const key = `${y}-${String(m).padStart(2, "0")}-01`;
      if (key.slice(0, 7) > end) break;
      out.push(key);
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }
    return out;
  }
  let day = grain === "week" ? weekStart(period.from) : period.from;
  while (day <= period.to) {
    out.push(day);
    day = addDays(day, grain === "week" ? 7 : 1);
  }
  return out;
}
