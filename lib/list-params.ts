// Parses list-page search params (search, status filter, sort, page) from the
// URL. Values are untrusted: anything unexpected falls back to a default.

export const PAGE_SIZE = 20;

export type StatusFilter = "all" | "active" | "inactive";
export type SortDir = "asc" | "desc";
export type RawSearchParams = Record<string, string | string[] | undefined>;

export type ListParams<S extends string> = {
  q: string;
  status: StatusFilter;
  sort: S;
  dir: SortDir;
  page: number;
};

export function first(params: RawSearchParams, key: string): string {
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export function parseListParams<S extends string>(
  params: RawSearchParams,
  sorts: readonly S[],
  defaults: { sort: S; dir: SortDir; status?: StatusFilter },
): ListParams<S> {
  const q = first(params, "q").normalize("NFC").trim().slice(0, 100);
  const statusRaw = first(params, "status");
  const status: StatusFilter =
    statusRaw === "all" || statusRaw === "active" || statusRaw === "inactive" ? statusRaw : (defaults.status ?? "all");
  const sortRaw = first(params, "sort") as S;
  const sort = sorts.includes(sortRaw) ? sortRaw : defaults.sort;
  const dirRaw = first(params, "dir");
  const dir: SortDir = dirRaw === "asc" || dirRaw === "desc" ? dirRaw : defaults.dir;
  const page = Math.min(Math.max(Number.parseInt(first(params, "page"), 10) || 1, 1), 10_000);
  return { q, status, sort, dir, page };
}

export function statusWhere(status: StatusFilter): { isActive?: boolean } {
  return status === "active" ? { isActive: true } : status === "inactive" ? { isActive: false } : {};
}

/** Builds a URL for the same list with some params changed (page resets unless given). */
export function listHref(pathname: string, current: RawSearchParams, changes: Record<string, string | number | null>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(current)) {
    const v = Array.isArray(value) ? value[0] : value;
    if (v && key !== "page" && key !== "notice") params.set(key, v);
  }
  for (const [key, value] of Object.entries(changes)) {
    if (value === null || value === "") params.delete(key);
    else params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}
