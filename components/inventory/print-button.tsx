"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Browser print (and "Save as PDF"); print styles hide the app chrome. */
export function PrintButton({ label = "Print / PDF" }: { label?: string }) {
  return (
    <Button variant="outline" className="h-9 px-3 print:hidden" onClick={() => window.print()}>
      <Printer aria-hidden />
      {label}
    </Button>
  );
}
