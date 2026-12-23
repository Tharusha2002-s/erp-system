"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";

/**
 * The query string most recently requested by any list control. router.replace
 * runs in a transition, so neither useSearchParams() nor window.location change
 * until the new page has loaded; a second control used during that time must
 * build on what was requested, not on the old URL (otherwise "Clear filters"
 * followed quickly by a filter change would bring the old search back).
 */
let intended: { pathname: string; query: string } | null = null;

/** The search box's pending (debounced) update. Any other change to `q` cancels it. */
let pendingSearch: ReturnType<typeof setTimeout> | undefined;

if (typeof window !== "undefined") {
  // Browser back/forward: the URL is the truth again.
  window.addEventListener("popstate", () => {
    intended = null;
  });
}

/** Updates one or more URL params (resetting to page 1) without a scroll jump. */
function useUrlParams() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const current = params.toString();

  // Once the URL has caught up with the requested query, follow the URL again.
  useEffect(() => {
    if (intended && intended.pathname === pathname && intended.query === current) intended = null;
  }, [pathname, current]);

  const set = (changes: Record<string, string | null>) => {
    // e.g. "Clear filters" pressed while a typed search is still waiting:
    // the typed search must not re-apply afterwards.
    if ("q" in changes) clearTimeout(pendingSearch);
    const base = intended && intended.pathname === pathname ? intended.query : window.location.search;
    const next = new URLSearchParams(base);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    next.delete("page");
    next.delete("notice");
    const query = next.toString();
    intended = { pathname, query };
    startTransition(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
  };
  return { params, set, pending };
}

/** Search box that updates `?q=` 300 ms after typing stops. */
export function SearchInput({ placeholder, label }: { placeholder: string; label: string }) {
  const { params, set, pending } = useUrlParams();
  const urlValue = params.get("q") ?? "";
  const [value, setValue] = useState(urlValue);
  const [syncedUrlValue, setSyncedUrlValue] = useState(urlValue);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Follow external URL changes (back/forward, "Clear filters") without
  // clobbering what is being typed (adjusting state during render).
  if (urlValue !== syncedUrlValue) {
    setSyncedUrlValue(urlValue);
    if (urlValue !== value.trim()) setValue(urlValue);
  }
  useEffect(() => () => clearTimeout(timer.current), []);

  const update = (next: string) => {
    setValue(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => set({ q: next.trim() || null }), 300);
    pendingSearch = timer.current;
  };

  return (
    <div className="relative w-full sm:max-w-xs">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => update(event.target.value)}
        className="h-9 pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
        maxLength={100}
      />
      {pending ? (
        <Loader2 className="absolute top-1/2 right-2.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-label="Searching" />
      ) : value ? (
        <button
          type="button"
          onClick={() => update("")}
          className="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground"
          aria-label="Clear search"
        >
          <X className="size-4" />
        </button>
      ) : null}
    </div>
  );
}

/** A filter dropdown bound to one URL param. The first option is "no filter". */
export function FilterSelect({
  param,
  label,
  options,
  defaultValue = "",
}: {
  param: string;
  label: string;
  options: { value: string; label: string }[];
  defaultValue?: string;
}) {
  const { params, set } = useUrlParams();
  return (
    <NativeSelect
      aria-label={label}
      value={params.get(param) ?? defaultValue}
      onChange={(event) => set({ [param]: event.target.value === defaultValue ? null : event.target.value })}
      className="w-full sm:w-44"
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </NativeSelect>
  );
}

/** Clears search and filters (keeps sorting). Shown only when something is active. */
export function ClearFilters({ params: keys }: { params: string[] }) {
  const { params, set } = useUrlParams();
  if (!keys.some((key) => params.get(key))) return null;
  return (
    <Button variant="ghost" size="sm" className="h-9" onClick={() => set(Object.fromEntries(keys.map((key) => [key, null])))}>
      <X aria-hidden />
      Clear filters
    </Button>
  );
}

/** Sort dropdown (sets `sort` and `dir` together); works on phones where headers are hidden. */
export function SortSelect({ options, current }: { options: { value: string; label: string }[]; current: string }) {
  const { set } = useUrlParams();
  // A header click can pick an order the dropdown doesn't list; show it honestly.
  const all = options.some((option) => option.value === current) ? options : [{ value: current, label: "Column order" }, ...options];
  return (
    <NativeSelect
      aria-label="Sort by"
      value={current}
      onChange={(event) => {
        const [sort, dir] = event.target.value.split(":");
        set({ sort, dir });
      }}
      className="w-full sm:w-48"
    >
      {all.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </NativeSelect>
  );
}

/** A date bound to one URL param (YYYY-MM-DD), e.g. a "from" / "to" range. */
export function DateFilter({ param, label, max }: { param: string; label: string; max?: string }) {
  const { params, set } = useUrlParams();
  return (
    <Input
      type="date"
      aria-label={label}
      title={label}
      value={params.get(param) ?? ""}
      max={max}
      onChange={(event) => set({ [param]: event.target.value || null })}
      className="h-9 w-full sm:w-40"
    />
  );
}
