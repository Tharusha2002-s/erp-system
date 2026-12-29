"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "radix-ui";
import {
  ArrowRight,
  BarChart3,
  Ban,
  Boxes,
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  CirclePause,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Compass,
  FileText,
  Loader2,
  type LucideIcon,
  Package,
  Receipt,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  Store,
  Tags,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/status-badge";
import { type GlobalSearchResult, globalSearch } from "@/lib/search/actions";
import {
  GROUP_LABEL,
  RECENT_KEY,
  RECORD_MIN_LENGTH,
  type SearchGroup,
  type SearchGroupKey,
  type SearchItem,
  type SearchStatus,
  addRecent,
  matchParts,
  normalizeQuery,
  orderGroups,
  parseRecent,
  searchPages,
  searchReports,
} from "@/lib/search/rules";

/**
 * Header search (T128): one box for pages, reports and records. Pages and
 * reports match instantly in the browser; records come from one server
 * action (session checked there) after a short pause in typing. Keyboard:
 * ↑ ↓ to move, Enter to open, Esc to close; Ctrl/⌘ K focuses it. Phones get
 * a search button that opens the same search full width.
 */

const GROUP_ICON: Record<SearchGroupKey, LucideIcon> = {
  pages: Compass,
  products: Package,
  categories: Tags,
  shops: Store,
  suppliers: Users,
  invoices: FileText,
  orders: ClipboardList,
  purchases: ShoppingCart,
  grns: ClipboardCheck,
  batches: Boxes,
  payments: Wallet,
  adjustments: SlidersHorizontal,
  expenses: Receipt,
  reports: BarChart3,
};

const TONE_ICON: Record<SearchStatus["tone"], LucideIcon> = {
  good: CheckCircle2,
  warning: CircleDashed,
  critical: CircleAlert,
  neutral: CirclePause,
  void: Ban,
};

const DEBOUNCE_MS = 250;
const PLACEHOLDER = "Search anything...";

type Option =
  | { kind: "item"; key: string; group: SearchGroupKey; item: SearchItem }
  | { kind: "all"; key: string; group: SearchGroupKey; label: string; href: string }
  | { kind: "recent"; key: string; query: string };

function readRecent(): string[] {
  try {
    return parseRecent(localStorage.getItem(RECENT_KEY));
  } catch {
    return [];
  }
}

function writeRecent(list: string[]): void {
  try {
    if (list.length) localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    else localStorage.removeItem(RECENT_KEY);
  } catch {
    // storage unavailable: recent searches are only a convenience
  }
}

/** The search state shared by the header box and the phone panel. */
function useGlobalSearch(onNavigate: () => void) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<GlobalSearchResult>({ query: "", groups: [] });
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const requestId = useRef(0);

  useEffect(() => () => clearTimeout(timer.current), []);

  const q = normalizeQuery(query);

  const search = useCallback((value: string, delay = DEBOUNCE_MS) => {
    clearTimeout(timer.current);
    const next = normalizeQuery(value);
    const id = ++requestId.current;
    if (next.length < RECORD_MIN_LENGTH) {
      setPending(false);
      setFailed(false);
      setResult({ query: next, groups: [] });
      return;
    }
    setPending(true);
    timer.current = setTimeout(async () => {
      try {
        const found = await globalSearch(next);
        if (id !== requestId.current) return; // a newer search is running
        setResult(found);
        setFailed(false);
        setActive(0);
      } catch {
        if (id !== requestId.current) return;
        setResult({ query: next, groups: [] });
        setFailed(true);
      } finally {
        if (id === requestId.current) setPending(false);
      }
    }, delay);
  }, []);

  const change = (value: string) => {
    setQuery(value);
    setActive(0);
    search(value);
  };

  const groups: SearchGroup[] = useMemo(() => {
    if (!q) return [];
    const records = q.length >= RECORD_MIN_LENGTH ? result.groups : [];
    return orderGroups([
      { key: "pages", label: GROUP_LABEL.pages, items: searchPages(q) },
      ...records,
      { key: "reports", label: GROUP_LABEL.reports, items: searchReports(q) },
    ]);
  }, [q, result.groups]);

  const options: Option[] = useMemo(() => {
    if (!q) return recent.map((text) => ({ kind: "recent" as const, key: `recent:${text}`, query: text }));
    return groups.flatMap((g) => [
      ...g.items.map((item) => ({ kind: "item" as const, key: item.key, group: g.key, item })),
      ...(g.allHref ? [{ kind: "all" as const, key: `all:${g.key}`, group: g.key, label: `Show all matching ${g.label.toLowerCase()}`, href: g.allHref }] : []),
    ]);
  }, [q, groups, recent]);

  const reset = () => {
    clearTimeout(timer.current);
    requestId.current++;
    setQuery("");
    setResult({ query: "", groups: [] });
    setPending(false);
    setFailed(false);
    setActive(0);
  };

  const choose = (option: Option | undefined) => {
    if (!option) return;
    if (option.kind === "recent") {
      setQuery(option.query);
      setActive(0);
      search(option.query, 0);
      return;
    }
    const next = addRecent(readRecent(), q);
    writeRecent(next);
    setRecent(next);
    router.push(option.kind === "item" ? option.item.href : option.href);
    reset();
    onNavigate();
  };

  const clearRecent = () => {
    writeRecent([]);
    setRecent([]);
  };

  const loadRecent = () => setRecent(readRecent());

  // Waiting for the server: the records shown are not yet for these words.
  const searching = q.length >= RECORD_MIN_LENGTH && (pending || result.query !== q);
  const total = groups.reduce((sum, g) => sum + g.items.length, 0);

  return { query, q, change, groups, options, active, setActive, choose, reset, recent, loadRecent, clearRecent, searching, failed, total };
}

type SearchState = ReturnType<typeof useGlobalSearch>;

function Highlight({ text, query }: { text: string; query: string }) {
  return (
    <>
      {matchParts(text, query).map((part, i) =>
        part.match ? (
          <mark key={i} className="rounded-[2px] bg-amber-200/80 text-inherit dark:bg-amber-400/30">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  );
}

const OPTION =
  "flex w-full cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-left text-sm outline-none aria-selected:bg-accent aria-selected:text-accent-foreground";

/** The result list: recent searches (empty box), grouped results, or "No results found". */
function Results({ state, listId, className }: { state: SearchState; listId: string; className?: string }) {
  const { q, groups, options, active, setActive, choose, recent, clearRecent, searching, failed, total } = state;
  const optionId = (index: number) => `${listId}-${index}`;
  const indexOf = new Map(options.map((option, index) => [option.key, index]));

  const optionProps = (key: string) => {
    const index = indexOf.get(key) ?? -1;
    return {
      id: optionId(index),
      role: "option" as const,
      "aria-selected": index === active,
      onMouseMove: () => index !== active && setActive(index),
      onClick: () => choose(options[index]),
      className: OPTION,
    };
  };

  if (!q) {
    if (!recent.length) return <p className={cn("px-3 py-6 text-center text-sm text-muted-foreground", className)}>Search pages, products, shops, suppliers, invoices, purchases, payments and more.</p>;
    return (
      <div className={className}>
        <div className="flex items-center justify-between px-2 pt-1 pb-1">
          <span id={`${listId}-recent`} className="text-xs font-medium text-muted-foreground">
            Recent searches
          </span>
          <button type="button" className="rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" onClick={clearRecent}>
            Clear
          </button>
        </div>
        <ul id={listId} role="listbox" aria-labelledby={`${listId}-recent`} data-testid="search-recent">
          {recent.map((text) => (
            <li key={text} {...optionProps(`recent:${text}`)}>
              <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{text}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className={className}>
      <p className="sr-only" aria-live="polite">
        {searching ? "Searching" : `${total} result${total === 1 ? "" : "s"}`}
      </p>
      {total > 0 && (
        <ul id={listId} role="listbox" aria-label="Search results">
          {groups.map((group) => {
            const Icon = GROUP_ICON[group.key];
            const headingId = `${listId}-${group.key}`;
            return (
              <li key={group.key} role="presentation" className="pb-1">
                <div id={headingId} className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                  {group.label}
                </div>
                <ul role="group" aria-labelledby={headingId} data-testid={`search-group-${group.key}`}>
                  {group.items.map((item) => (
                    <li key={item.key} {...optionProps(item.key)}>
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-background text-muted-foreground">
                        <Icon className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-baseline gap-2">
                          <span className="truncate font-medium">
                            <Highlight text={item.title} query={q} />
                          </span>
                          {item.reference && (
                            <span className="shrink-0 font-mono text-xs text-muted-foreground">
                              <Highlight text={item.reference} query={q} />
                            </span>
                          )}
                        </span>
                        {item.subtitle && (
                          <span className="block truncate text-xs text-muted-foreground">
                            <Highlight text={item.subtitle} query={q} />
                          </span>
                        )}
                      </span>
                      {item.status && <StatusBadge icon={TONE_ICON[item.status.tone]} tone={item.status.tone === "void" ? "neutral" : item.status.tone} label={item.status.label} className="hidden sm:inline-flex" />}
                    </li>
                  ))}
                  {group.allHref && (
                    <li {...optionProps(`all:${group.key}`)}>
                      <span className="flex size-8 shrink-0 items-center justify-center text-muted-foreground">
                        <ArrowRight className="size-4" aria-hidden />
                      </span>
                      <span className="text-xs font-medium text-muted-foreground">Show all matching {group.label.toLowerCase()}</span>
                    </li>
                  )}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
      {searching && (
        <p className="flex items-center gap-2 px-3 py-3 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Searching…
        </p>
      )}
      {!searching && failed && (
        <p role="alert" className="px-3 py-3 text-sm text-destructive">
          Search is not available right now. Check the connection and try again.
        </p>
      )}
      {!searching && !failed && total === 0 && (
        <div className="px-3 py-6 text-center" data-testid="search-no-results">
          <p className="text-sm font-medium">No results found</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {q.length < RECORD_MIN_LENGTH ? `Type at least ${RECORD_MIN_LENGTH} characters to search records.` : "Try another name, number, code or phone number."}
          </p>
        </div>
      )}
    </div>
  );
}

/** The text box with its icon, clear button and keyboard handling. */
function SearchInput({
  state,
  listId,
  open,
  setOpen,
  inputRef,
  onEscape,
  className,
}: {
  state: SearchState;
  listId: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onEscape?: () => void;
  className?: string;
}) {
  const { query, change, options, active, setActive, choose, reset, loadRecent } = state;
  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label="Search anything"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
        placeholder={PLACEHOLDER}
        value={query}
        maxLength={200}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
        data-testid="global-search-input"
        className="h-9 pr-9 pl-8"
        onFocus={() => {
          loadRecent();
          setOpen(true);
        }}
        onChange={(event) => {
          change(event.target.value);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
            setActive(options.length ? (active + 1) % options.length : 0);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive(options.length ? (active - 1 + options.length) % options.length : 0);
          } else if (event.key === "Enter") {
            event.preventDefault();
            if (open) choose(options[active]);
          } else if (event.key === "Escape") {
            if (onEscape) onEscape();
            else {
              event.preventDefault();
              setOpen(false);
              inputRef.current?.blur();
            }
          }
        }}
      />
      {query && (
        <button
          type="button"
          aria-label="Clear search"
          className="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
          onMouseDown={(event) => event.preventDefault()} // keep the focus in the box
          onClick={() => {
            reset();
            setOpen(true);
            inputRef.current?.focus();
          }}
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

/** md and up: the box in the header with its results in a drop-down below it. */
function HeaderSearch({ inputRef }: { inputRef: React.RefObject<HTMLInputElement | null> }) {
  const [open, setOpen] = useState(false);
  const state = useGlobalSearch(() => {
    setOpen(false);
    inputRef.current?.blur();
  });
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={root}
      className="relative hidden w-56 md:block lg:w-64 xl:w-80"
      data-testid="global-search"
      onBlur={(event) => {
        if (!root.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <SearchInput state={state} listId={listId} open={open} setOpen={setOpen} inputRef={inputRef} />
      {open && (
        <div
          className="absolute top-full right-0 z-50 mt-1.5 max-h-[min(70vh,34rem)] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg animate-in fade-in-0 zoom-in-95"
          data-testid="search-results"
          onMouseDown={(event) => event.preventDefault()} // a click on a result keeps the focus in the box
        >
          <Results state={state} listId={listId} />
        </div>
      )}
    </div>
  );
}

/** Phones and small tablets: a search button that opens the search across the top of the screen. */
function PhoneSearch({ open, setOpen }: { open: boolean; setOpen: (open: boolean) => void }) {
  const state = useGlobalSearch(() => setOpen(false));
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) state.reset();
      }}
    >
      <Dialog.Trigger asChild>
        <Button variant="ghost" size="icon" className="md:hidden" aria-label="Search" data-testid="global-search-open">
          <Search aria-hidden />
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/20 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0" />
        <Dialog.Content
          className="fixed inset-x-0 top-0 z-50 flex max-h-[100dvh] flex-col border-b bg-background pt-[env(safe-area-inset-top,0px)] shadow-lg outline-none data-open:animate-in data-open:slide-in-from-top-2"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            inputRef.current?.focus();
          }}
          data-testid="global-search-panel"
        >
          <Dialog.Title className="sr-only">Search</Dialog.Title>
          <Dialog.Description className="sr-only">Search pages, products, shops, suppliers, invoices, purchases and payments.</Dialog.Description>
          <div className="flex items-center gap-2 border-b p-2">
            <SearchInput state={state} listId={listId} open inputRef={inputRef} setOpen={() => undefined} onEscape={() => undefined} className="flex-1" />
            <Dialog.Close asChild>
              <Button variant="ghost" size="sm">
                Cancel
              </Button>
            </Dialog.Close>
          </div>
          <Results state={state} listId={listId} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1 pb-[calc(env(safe-area-inset-bottom,0px)+0.25rem)]" />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function GlobalSearch() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [phoneOpen, setPhoneOpen] = useState(false);

  // Ctrl+K / ⌘K: the header box when it is shown, otherwise the phone panel.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      const box = inputRef.current;
      if (box && box.offsetParent !== null) box.focus();
      else setPhoneOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <HeaderSearch inputRef={inputRef} />
      <PhoneSearch open={phoneOpen} setOpen={setPhoneOpen} />
    </>
  );
}
