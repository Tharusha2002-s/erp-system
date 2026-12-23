// Display formatting only. Never use these results for calculations: money
// arithmetic stays in PostgreSQL NUMERIC or Prisma.Decimal.

type NumericLike = number | string | { toString(): string } | null | undefined;

function toNumber(value: NumericLike): number {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === "number" ? value : Number(value.toString());
  return Number.isFinite(parsed) ? parsed : 0;
}

const amountFormat = new Intl.NumberFormat("en-LK", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const compactFormat = new Intl.NumberFormat("en-LK", {
  notation: "compact",
  maximumFractionDigits: 1,
});

function currencyPrefix(currency: string): string {
  // SRS examples use "Rs." for Sri Lankan Rupees.
  return currency === "LKR" ? "Rs." : currency;
}

/** "Rs. 1,234.50" (negative: "-Rs. 80.00"). */
export function formatMoney(value: NumericLike, currency = "LKR"): string {
  const amount = toNumber(value);
  const sign = amount < 0 ? "-" : "";
  return `${sign}${currencyPrefix(currency)} ${amountFormat.format(Math.abs(amount))}`;
}

/** Axis ticks: full under 10,000, compact above ("Rs. 25K"). */
export function formatMoneyTick(value: number, currency = "LKR"): string {
  const text = Math.abs(value) >= 10_000 ? compactFormat.format(value) : new Intl.NumberFormat("en-LK").format(value);
  return `${currencyPrefix(currency)} ${text}`;
}

/** Quantities keep up to 3 decimals (kg / litre) and drop trailing zeros. */
export function formatQuantity(value: NumericLike): string {
  return new Intl.NumberFormat("en-LK", { maximumFractionDigits: 3 }).format(toNumber(value));
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat("en-LK").format(value);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-23" (or a Date holding that calendar day in UTC) -> "23 Dec 2026". */
export function formatCalendarDate(value: string | Date): string {
  const iso = typeof value === "string" ? value : value.toISOString().slice(0, 10);
  const [year, month, day] = iso.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** "2026-12" -> "Dec" (short) or "Dec 2026" (long). */
export function formatMonthKey(key: string, style: "short" | "long" = "short"): string {
  const [year, month] = key.split("-").map(Number);
  return style === "short" ? MONTHS[month - 1] : `${MONTHS[month - 1]} ${year}`;
}

/** ISO timestamp -> "23 Dec 2026, 14:05" in the business time zone. */
export function formatDateTime(iso: string, timeZone = "Asia/Colombo"): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

/** Bytes -> "1.2 MB" / "340 KB". */
export function formatBytes(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Unit prices keep up to 4 decimals (buying cost), at least 2: "208.3333", "150.00". */
export function formatUnitPrice(value: NumericLike): string {
  return new Intl.NumberFormat("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(toNumber(value));
}
