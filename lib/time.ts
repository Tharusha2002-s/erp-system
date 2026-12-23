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
