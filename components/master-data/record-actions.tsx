"use client";

import Link from "next/link";
import { CirclePause, CirclePlay, Pencil, Trash2 } from "lucide-react";
import { ConfirmAction } from "@/components/feedback/confirm-action";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/action-result";

/**
 * Edit / activate-deactivate / delete buttons for a master-data record.
 * Delete is offered only when nothing references the record; otherwise the
 * reason is shown and deactivation is the way to retire it.
 */
export function RecordActions({
  noun,
  name,
  editHref,
  isActive,
  inUse,
  inUseReason,
  onSetActive,
  onDelete,
  deactivateEffect,
}: {
  noun: string;
  name: string;
  editHref: string;
  isActive: boolean;
  inUse: boolean;
  inUseReason: string;
  onSetActive: (active: boolean) => Promise<ActionResult>;
  onDelete: () => Promise<ActionResult | void>;
  deactivateEffect: string;
}) {
  return (
    <div className="flex flex-col gap-1.5 md:max-w-sm md:items-end">
      <div className="flex flex-wrap gap-2 md:justify-end">
      <Button asChild variant="outline" className="h-9 px-3">
        <Link href={editHref}>
          <Pencil aria-hidden />
          Edit
        </Link>
      </Button>
      {isActive ? (
        <ConfirmAction
          trigger={
            <Button variant="outline" className="h-9 px-3">
              <CirclePause aria-hidden />
              Deactivate
            </Button>
          }
          title={`Deactivate this ${noun}?`}
          description={
            <>
              <strong>{name}</strong> will be kept with all its history. {deactivateEffect} You can activate it again at any time.
            </>
          }
          confirmLabel="Deactivate"
          action={() => onSetActive(false)}
        />
      ) : (
        <ConfirmAction
          trigger={
            <Button variant="outline" className="h-9 px-3">
              <CirclePlay aria-hidden />
              Activate
            </Button>
          }
          title={`Activate this ${noun}?`}
          description={
            <>
              <strong>{name}</strong> will be available again for new records.
            </>
          }
          confirmLabel="Activate"
          action={() => onSetActive(true)}
        />
      )}
      {inUse ? (
        <Button variant="outline" className="h-9 px-3" disabled title={inUseReason} aria-describedby="delete-blocked">
          <Trash2 aria-hidden />
          Delete
        </Button>
      ) : (
        <ConfirmAction
          destructive
          trigger={
            <Button variant="outline" className="h-9 px-3 text-destructive hover:text-destructive">
              <Trash2 aria-hidden />
              Delete
            </Button>
          }
          title={`Delete this ${noun}?`}
          description={
            <>
              <strong>{name}</strong> will be permanently deleted. This can&apos;t be undone.
            </>
          }
          confirmLabel="Delete"
          action={onDelete}
        />
      )}
      </div>
      {inUse && (
        <p id="delete-blocked" className="text-xs text-muted-foreground md:text-right">
          {inUseReason}
        </p>
      )}
    </div>
  );
}
