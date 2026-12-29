import { redirect } from "next/navigation";
import { first } from "@/lib/list-params";

/**
 * Every sale starts as a collected order now (T134): the old "New delivery"
 * address opens Collect order, keeping a chosen shop (?shop=) or a voided
 * invoice to start from (?from=).
 */
export default async function NewDeliveryPage({ searchParams }: PageProps<"/deliveries/new">) {
  const raw = await searchParams;
  const query = new URLSearchParams();
  for (const key of ["shop", "from", "notice"]) if (first(raw, key)) query.set(key, first(raw, key));
  redirect(`/orders/new${query.size ? `?${query}` : ""}`);
}
