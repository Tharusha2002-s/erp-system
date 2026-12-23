"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Loader2, Plus, Search } from "lucide-react";
import { cn } from "cn";
import { Input } from "@/components/ui/input";
import { formatUnitPrice } from "@/lib/format";
import { type ProductOption, searchPurchaseProducts } from "@/lib/purchases/actions";

/**
 * Searches active products (English, Sinhala or code) and adds the chosen one
 * to the purchase. Keyboard: arrows to move, Enter to add, Esc to close.
 */
export function ProductPicker({
  supplierId,
  excludeIds,
  onAdd,
}: {
  supplierId: string;
  excludeIds: Set<string>;
  onAdd: (product: ProductOption) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProductOption[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [searched, setSearched] = useState(false);
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const requestId = useRef(0);
  const listId = useId();
  const inputId = useId();

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      clearTimeout(closeTimer.current);
    },
    [],
  );

  const search = (value: string) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const id = ++requestId.current;
      startTransition(async () => {
        const found = await searchPurchaseProducts(value, supplierId || null);
        if (id !== requestId.current) return; // a newer search is running
        setResults(found);
        setActive(0);
        setSearched(true);
      });
    }, 250);
  };

  const add = (product: ProductOption) => {
    if (excludeIds.has(product.id)) return;
    onAdd(product);
    setQuery("");
    setOpen(false);
    setResults([]);
    setSearched(false);
  };

  const available = results.filter((p) => !excludeIds.has(p.id));

  return (
    <div className="relative">
      <label htmlFor={inputId} className="sr-only">
        Search products to add
      </label>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        id={inputId}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && available[active] ? `${listId}-${available[active].id}` : undefined}
        placeholder="Add a product: search English or Sinhala name, or code"
        value={query}
        autoComplete="off"
        className="h-10 pr-9 pl-8"
        onFocus={() => {
          // A close scheduled by an earlier blur (e.g. focus moving to a new
          // line's quantity) must not shut the list the user is reopening.
          clearTimeout(closeTimer.current);
          setOpen(true);
          if (!searched) search(query);
        }}
        onBlur={() => {
          closeTimer.current = setTimeout(() => setOpen(false), 150);
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          search(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActive((i) => Math.min(i + 1, Math.max(available.length - 1, 0)));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (event.key === "Enter") {
            event.preventDefault(); // never submit the purchase from the search box
            if (available[active]) add(available[active]);
          } else if (event.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {pending && <Loader2 className="absolute top-1/2 right-2.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-label="Searching" />}

      {open && (searched || pending) && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Products"
          className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          {available.length === 0 && !pending ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">
              {results.length > 0 ? "All matching products are already on this purchase." : "No active products match."}
            </li>
          ) : (
            available.map((product, index) => (
              <li
                key={product.id}
                id={`${listId}-${product.id}`}
                role="option"
                aria-selected={index === active}
                className={cn("flex cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 text-sm", index === active && "bg-muted")}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(event) => {
                  event.preventDefault(); // keep focus until added
                  add(product);
                }}
              >
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">
                    {product.nameEn}
                    {product.nameSi && (
                      <span className="ml-2 font-normal text-muted-foreground" lang="si">
                        {product.nameSi}
                      </span>
                    )}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {[product.sku, product.unit, product.lastUnitCost ? `last bought at Rs. ${formatUnitPrice(product.lastUnitCost)}` : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
