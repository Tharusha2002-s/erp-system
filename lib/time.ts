// Business-calendar helpers. Business dates (invoice, purchase, payment and
// expense dates) are PostgreSQL DATE columns holding the calendar day in the
// business time zone (Asia/Colombo by default), while the server may run in
// UTC. These helpers compute "today" and month boundaries in that zone.

/** Calendar day "YYYY-MM-DD" in the given IANA time zone. */
export function calendarDateIn(timeZone: string, at: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

/** Hour of day (0-23) in the given time zone. */
export function hourIn(timeZone: string, at: Date = new Date()): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(at),
  );
}

/** "YYYY-MM-DD" -> "YYYY-MM-01". */
export function monthStartOf(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

/** The `count` month keys ending with the month of `day`, oldest first. */
export function trailingMonthKeys(day: string, count: number): string[] {
  const [year, month] = day.split("-").map(Number);
  const keys: string[] = [];
  for (let offset = count - 1; offset >= 0; offset--) {
    const d = new Date(Date.UTC(year, month - 1 - offset, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return keys;
}

/**
 * "YYYY-MM-DD" -> Date at UTC midnight, the value Prisma writes to and
 * compares against a `@db.Date` column for that calendar day.
 */
export function toDbDate(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** Date read from a `@db.Date` column -> "YYYY-MM-DD". */
export function fromDbDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** Minutes the zone is ahead of UTC at a given instant (Asia/Colombo: +330). */
function zoneOffsetMinutes(timeZone: string, at: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** "2026-12-23T14:30" (wall clock in `timeZone`) -> UTC Date, or null if malformed. */
export function zonedLocalToUtc(local: string, timeZone: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!match) return null;
  const [, y, mo, d, h, mi] = match.map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  if (Number.isNaN(guess)) return null;
  const check = new Date(guess);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null; // e.g. 31 Feb
  return new Date(guess - zoneOffsetMinutes(timeZone, new Date(guess)) * 60000);
}

/** UTC Date -> "2026-12-23T14:30" wall clock in `timeZone` (for datetime-local inputs). */
export function utcToZonedLocal(at: Date, timeZone: string): string {
  const shifted = new Date(at.getTime() + zoneOffsetMinutes(timeZone, at) * 60000);
  return shifted.toISOString().slice(0, 16);
}

/** Start (inclusive) and end (exclusive) instants of a calendar day in `timeZone`. */
export function zonedDayRange(day: string, timeZone: string): { start: Date; end: Date } {
  const start = zonedLocalToUtc(`${day}T00:00`, timeZone)!;
  const next = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10) + 1));
  const end = zonedLocalToUtc(`${next.toISOString().slice(0, 10)}T00:00`, timeZone)!;
  return { start, end };
}

/**
 * True for a real calendar day written as YYYY-MM-DD. "2026-02-30" is
 * rejected: JavaScript would roll it into March and PostgreSQL would refuse it.
 */
/**
 * T133 (owner's request, 29 Dec 2026): business dates may be in the past, today
 * or the future. Only this sanity range applies, to catch typing mistakes (a
 * five-digit year, 1900): nothing is limited to today.
 */
export const EARLIEST_DAY = "2000-01-01";
export const LATEST_DAY = "2099-12-31";
export const REALISTIC_DAY_TEXT = "Enter a realistic date (between 2000 and 2099).";

/** A calendar day inside the sanity range (past, today or future). */
export function isRealisticDay(value: string): boolean {
  return value >= EARLIEST_DAY && value <= LATEST_DAY;
}

export function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value;
}
