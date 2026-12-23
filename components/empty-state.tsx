import type { LucideIcon } from "lucide-react";
import { cn } from "cn";

/**
 * Honest "nothing here yet" state. Used instead of placeholder numbers or
 * sample rows: the dashboard never shows invented business data.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  className,
  compact = false,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center",
        compact ? "gap-2 py-6" : "gap-3 py-10",
        className,
      )}
    >
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="flex max-w-xs flex-col gap-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}
