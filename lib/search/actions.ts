"use server";

import { verifySession } from "@/lib/auth/dal";
import { searchRecords } from "./queries";
import { RECORD_MIN_LENGTH, type SearchGroup, normalizeQuery } from "./rules";

export type GlobalSearchResult = { query: string; groups: SearchGroup[] };

/**
 * The header search box (T128): signed-in owner only. The query is cleaned
 * and capped here (normalizeQuery) whatever the browser sends; pages and
 * reports are matched in the browser, records here.
 */
export async function globalSearch(query: unknown): Promise<GlobalSearchResult> {
  await verifySession();
  const q = normalizeQuery(query);
  if (q.length < RECORD_MIN_LENGTH) return { query: q, groups: [] };
  return { query: q, groups: await searchRecords(q) };
}
