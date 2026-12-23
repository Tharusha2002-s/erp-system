"use client";

import { useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { cn } from "cn";
import { FilterSelect } from "@/components/list/list-controls";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { type Period, PERIOD_LABEL, PERIOD_PRESETS } from "@/lib/reports/period";

/** Replaces some URL params (dropping `page`), keeping the rest. */
function useReplace() {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const replace = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    next.delete("page");
    next.delete("all");
    const query = next.toString();
    startTransition(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
  };
  return { replace, pending };
}

/**
 * Period presets as chips, plus a custom from / to. A preset clears any custom
 * dates; editing a date switches to "Custom". The server resolves presets in
 * the business time zone, so "today" is the shop's day, not the browser's.
 */
export function PeriodPicker({ period, today }: { period: Period; today: string }) {
  const { replace, pending } = useReplace();
  const setDay = (key: "from" | "to", value: string) => {
    if (!value) return;
    const range = { from: period.from, to: period.to, [key]: value };
    replace({ period: "custom", from: range.from, to: range.to });
  };
  return (
    <div className="flex flex-col gap-2 print:hidden" data-testid="period-picker">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Period">
        {PERIOD_PRESETS.filter((p) => p !== "custom").map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={period.preset === p}
            onClick={() => replace({ period: p, from: null, to: null })}
            className={cn("rounded-full border px-3 py-1 text-sm", period.preset === p ? "border-foreground bg-foreground text-background" : "hover:bg-muted")}
          >
            {PERIOD_LABEL[p]}
          </button>
        ))}
        {pending && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className={cn("text-muted-foreground", period.preset === "custom" && "font-medium text-foreground")}>Custom</span>
        <Input type="date" aria-label="From date" value={period.from} max={today} onChange={(e) => setDay("from", e.target.value)} className="h-9 w-40" />
        <span className="text-muted-foreground" aria-hidden>
          –
        </span>
        <Input type="date" aria-label="To date" value={period.to} max={today} onChange={(e) => setDay("to", e.target.value)} className="h-9 w-40" />
      </div>
    </div>
  );
}

export type FilterField = { param: string; label: string; options: { value: string; label: string }[] };

/** The filters the current report declares (and only those). */
export function ReportFilterBar({ fields }: { fields: FilterField[] }) {
  if (fields.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2 print:hidden" data-testid="report-filters">
      {fields.map((f) => (
        <FilterSelect key={`${f.param}-${f.label}`} param={f.param} label={`Filter: ${f.label}`} options={f.options} defaultValue={f.options[0]?.value ?? ""} />
      ))}
    </div>
  );
}

/** Report chooser for small screens (the grouped menu is a sidebar on large ones). */
export function ReportSelect({ groups, current }: { groups: { label: string; reports: { kind: string; label: string }[] }[]; current: string }) {
  const { replace } = useReplace();
  return (
    <NativeSelect
      aria-label="Choose a report"
      value={current}
      onChange={(e) => {
        // A new report keeps only the period; its own filters start at their defaults.
        const keep = new URLSearchParams(window.location.search);
        const changes: Record<string, string | null> = {};
        for (const k of keep.keys()) if (!["period", "from", "to"].includes(k)) changes[k] = null;
        replace({ ...changes, report: e.target.value });
      }}
      className="w-full"
    >
      {groups.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.reports.map((r) => (
            <option key={r.kind} value={r.kind}>
              {r.label}
            </option>
          ))}
        </optgroup>
      ))}
    </NativeSelect>
  );
}
