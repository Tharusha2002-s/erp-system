"use client";

import { Fragment, type ReactNode, useId } from "react";
import { useRouter } from "next/navigation";

/**
 * Next.js keeps recently visited pages mounted but hidden (React Activity),
 * so a form would otherwise show stale values when opened again. Keying by
 * `bfcacheId` starts the form fresh on every new visit (link/push), while
 * browser back/forward still restores an unsaved draft.
 */
export function FreshOnNavigate({ children }: { children: ReactNode }) {
  const { bfcacheId } = useRouter();
  return <Fragment key={bfcacheId}>{children}</Fragment>;
}

/**
 * Element ids unique to this form instance. Hidden preserved pages stay in the
 * DOM, so plain ids like "name" would collide and labels could point at a
 * hidden field.
 */
export function useFieldIds(): (name: string) => string {
  const uid = useId();
  return (name: string) => `${uid}${name}`;
}
