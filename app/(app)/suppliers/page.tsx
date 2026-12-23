import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/module-placeholder";

export const metadata: Metadata = { title: "Suppliers" };

export default function Page() {
  return <ModulePlaceholder href="/suppliers" />;
}
