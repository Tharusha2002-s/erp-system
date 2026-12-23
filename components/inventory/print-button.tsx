"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { printDocument } from "@/lib/native/print";

/** Print (and "Save as PDF") in the browser or the Android app; print styles hide the app chrome. */
export function PrintButton({ label = "Print / PDF" }: { label?: string }) {
  return (
    <Button variant="outline" className="h-9 px-3 print:hidden" onClick={() => void printDocument({ name: document.title })}>
      <Printer aria-hidden />
      {label}
    </Button>
  );
}
