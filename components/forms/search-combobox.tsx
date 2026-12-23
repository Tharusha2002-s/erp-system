"use client";

import { type ReactNode, useEffect, useId, useRef, useState, useTransition } from "react";
import { Loader2, Search } from "lucide-react";
import { cn } from "cn";
import { Input } from "@/components/ui/input";

/**
 * Search box with a server-backed result list (WAI-ARIA combobox). Typing
 * searches after a short pause; arrows move, Enter picks, Esc closes. Options
 * can be disabled with a reason (e.g. already added).
 */
export function SearchCombobox<T>({
  id,
  label,
  placeholder,
  search,
  getKey,
  renderOption,
  disabledReason,
  onSelect,
  emptyText,
  invalid,
  describedBy,
}: {
  id?: string;
  label: string;
  placeholder: string;
  search: (query: string) => Promise<T[]>;
  getKey: (item: T) => string;
  renderOption: (item: T) => ReactNode;
  disabledReason?: (item: T) => string | null;
  onSelect: (item: T) => void;
  emptyText: string;
  invalid?: boolean;
  describedBy?: string;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<T[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [searched, setSearched] = useState(false);
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const requestId = useRef(0);
  const listId = useId();
  const fallbackId = useId();
  const inputId = id ?? fallbackId;

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      clearTimeout(closeTimer.current);
    },
    [],
  );

  const run = (value: string) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const current = ++requestId.current;
      startTransition(async () => {
        const found = await search(value);
        if (current !== requestId.current) return; // a newer search is running
        setResults(found);
        setActive(Math.max(0, found.findIndex((item) => !disabledReason?.(item))));
        setSearched(true);
      });
    }, 250);
  };

  const pick = (item: T) => {
    if (disabledReason?.(item)) return;
    onSelect(item);
    setQuery("");
    setOpen(false);
    setResults([]);
    setSearched(false);
  };

  const move = (step: 1 | -1) => {
    if (results.length === 0) return;
    let next = active;
    for (let i = 0; i < results.length; i++) {
      next = Math.min(Math.max(next + step, 0), results.length - 1);
      if (!disabledReason?.(results[next])) break;
    }
    setActive(next);
  };

  return (
    <div className="relative">
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        id={inputId}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        aria-activedescendant={open && results[active] ? `${listId}-${getKey(results[active])}` : undefined}
        placeholder={placeholder}
        value={query}
        autoComplete="off"
        className="h-10 pr-9 pl-8"
        onFocus={() => {
          clearTimeout(closeTimer.current);
          setOpen(true);
          if (!searched) run(query);
        }}
        onBlur={() => {
          closeTimer.current = setTimeout(() => setOpen(false), 150);
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          run(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            move(1);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            move(-1);
          } else if (event.key === "Enter") {
            event.preventDefault(); // never submit the surrounding form from the search box
            if (results[active]) pick(results[active]);
          } else if (event.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {pending && <Loader2 className="absolute top-1/2 right-2.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-label="Searching" />}

      {open && (searched || pending) && (
        <ul id={listId} role="listbox" aria-label={label} className="absolute z-20 mt-1 max-h-96 w-full overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg">
          {results.length === 0 && !pending ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">{emptyText}</li>
          ) : (
            results.map((item, index) => {
              const reason = disabledReason?.(item) ?? null;
              return (
                <li
                  key={getKey(item)}
                  id={`${listId}-${getKey(item)}`}
                  role="option"
                  aria-selected={index === active}
                  aria-disabled={reason ? true : undefined}
                  className={cn("rounded-md px-3 py-2 text-sm", reason ? "cursor-not-allowed opacity-60" : "cursor-pointer", index === active && !reason && "bg-muted")}
                  onMouseEnter={() => !reason && setActive(index)}
                  onMouseDown={(event) => {
                    event.preventDefault(); // keep focus until picked
                    pick(item);
                  }}
                >
                  {renderOption(item)}
                  {reason && <span className="mt-0.5 block text-xs text-muted-foreground">{reason}</span>}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
