"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { Bluetooth, Image as ImageIcon, Loader2, Printer, Smartphone } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { shareFile } from "@/lib/native/files";
import { isNativeApp } from "@/lib/native/platform";
import { printDocument } from "@/lib/native/print";
import { bluetoothAvailable, connectPrinter, connectedPrinterName, paperForPrinter, printerErrorMessage, sendToPrinter } from "@/lib/printing/bluetooth";
import { rasterJob, toMonochrome, trimBottom } from "@/lib/printing/escpos";
import { RAWBT_PLAY_URL, rawbtUrl } from "@/lib/printing/rawbt";
import { drawReceipt, loadReceiptFonts } from "@/lib/printing/receipt-canvas";
import type { ReceiptData } from "@/lib/printing/receipt-data";
import { ThermalReceipt } from "./thermal-receipt";

const STORAGE_KEY = "receipt-paper-mm";
const noSubscription = () => () => {};

function savedPaper(): 58 | 80 | null {
  try {
    const saved = Number(localStorage.getItem(STORAGE_KEY));
    return saved === 58 || saved === 80 ? saved : null;
  } catch {
    return null; // storage unavailable: keep the business default
  }
}

/**
 * Shop receipt for the portable thermal printer, four ways:
 *  - Print: the browser's print dialog (printer installed on this computer or
 *    phone), page sized to the receipt so the roll isn't wasted;
 *  - RawBT: hands the ESC/POS job to the RawBT Android app, which owns the
 *    Bluetooth link to the printer (works with Classic-Bluetooth printers);
 *  - Bluetooth: straight to a BLE ESC/POS printer (Chrome / Edge);
 *  - Share image: a PNG at printer resolution for the printer's own app.
 * Sinhala is drawn by the browser in every case.
 */
export function ReceiptPrinter({ data }: { data: ReceiptData }) {
  // Per-device choice (a phone may use 58 mm while the office uses 80 mm).
  const saved = useSyncExternalStore(noSubscription, savedPaper, () => null);
  const hasBluetooth = useSyncExternalStore(noSubscription, bluetoothAvailable, () => false);
  const connected = useSyncExternalStore(noSubscription, connectedPrinterName, () => null);
  const [chosen, setChosen] = useState<58 | 80 | null>(null);
  const paper = chosen ?? saved ?? data.paper;
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [connectedNow, setPrinter] = useState<string | null>(null);
  const printer = connectedNow ?? connected;
  const receiptRef = useRef<HTMLDivElement>(null);

  const choose = (mm: 58 | 80) => {
    setChosen(mm);
    try {
      localStorage.setItem(STORAGE_KEY, String(mm));
    } catch {
      // ignore
    }
  };

  const render = async (mm: 58 | 80 = paper) => {
    await loadReceiptFonts();
    return drawReceipt(document.createElement("canvas"), data, mm);
  };

  const printSystem = () => {
    // Size the page to the receipt: one continuous page on a roll printer.
    const el = receiptRef.current?.querySelector<HTMLElement>("[data-testid=thermal-receipt]");
    const heightMm = el ? Math.ceil((el.getBoundingClientRect().height * 25.4) / 96) + 4 : 297;
    if (isNativeApp()) {
      // Android print screen with the paper set to the receipt (also "Save as PDF").
      void printDocument({ name: data.number, widthMm: paper, heightMm }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
      return;
    }
    const style = document.createElement("style");
    style.dataset.receiptPage = "true";
    style.textContent = `@page { size: ${paper}mm ${heightMm}mm; margin: 0; }`;
    document.head.appendChild(style);
    const cleanup = () => {
      style.remove();
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
  };

  /** The receipt as an ESC/POS raster job (what both Bluetooth and RawBT send). */
  const buildJob = async (mm: 58 | 80) => {
    const canvas = await render(mm);
    const ctx = canvas.getContext("2d")!;
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const bits = toMonochrome(image.data, canvas.width, canvas.height);
    const height = trimBottom(bits, canvas.width / 8, canvas.height);
    return rasterJob(bits, canvas.width, height);
  };

  const printRawBT = async () => {
    setError(null);
    setBusy(true);
    try {
      setStatus("Preparing the receipt…");
      const job = await buildJob(paper);
      // Opens RawBT, which prints on the printer chosen in its settings.
      window.location.href = rawbtUrl(job);
      setStatus(`Sent to RawBT (${paper} mm). If nothing opened, install RawBT first.`);
    } catch (e) {
      setStatus(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const printBluetooth = async () => {
    setError(null);
    setBusy(true);
    try {
      let name = connectedPrinterName();
      if (!name) {
        setStatus(isNativeApp() ? "Choose your printer in the list…" : "Choose your printer in the browser's Bluetooth window…");
        name = await connectPrinter();
        setPrinter(name);
      }
      // A known 58 mm / 80 mm printer (from its Bluetooth name) decides the width:
      // an 80 mm image is wider than a 58 mm print head.
      const fits = paperForPrinter(name);
      const mm = fits ?? paper;
      if (fits && fits !== paper) choose(fits);
      setStatus(fits && fits !== paper ? `${name} uses ${fits} mm paper: switched to ${fits} mm. Preparing the receipt…` : "Preparing the receipt…");
      const job = await buildJob(mm);
      await sendToPrinter(job, (f) => setStatus(`Printing on ${name}… ${Math.round(f * 100)}%`));
      setStatus(`Sent to ${name} (${mm} mm).`);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setStatus(null);
      setError(/cancel|chosen|NotFoundError/i.test(message) ? "No printer was chosen." : printerErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const shareImage = async () => {
    setError(null);
    setBusy(true);
    try {
      const canvas = await render();
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't create the image."))), "image/png"));
      const file = new File([blob], `${data.number}.png`, { type: "image/png" });
      if (isNativeApp()) {
        await shareFile(blob, file.name, data.number);
        setStatus("Shared. Choose your printer app to print it.");
      } else if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: data.number });
        setStatus("Shared. Choose your printer app to print it.");
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        setStatus("Image saved. Print it from your printer's app.");
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (!/abort|cancel/i.test(message)) setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-3 print:hidden" data-testid="receipt-toolbar">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">Paper</span>
          <div className="flex rounded-lg border p-0.5" role="radiogroup" aria-label="Paper width">
            {([80, 58] as const).map((mm) => (
              <button
                key={mm}
                type="button"
                role="radio"
                aria-checked={paper === mm}
                onClick={() => choose(mm)}
                className={cn("rounded-md px-3 py-1 text-sm", paper === mm ? "bg-foreground text-background" : "hover:bg-muted")}
              >
                {mm} mm
              </button>
            ))}
          </div>
          <div className="ml-auto flex flex-wrap gap-2">
            <Button type="button" className="h-9 px-3" onClick={printSystem} disabled={busy}>
              <Printer aria-hidden />
              Print
            </Button>
            <Button type="button" variant="outline" className="h-9 px-3" onClick={printRawBT} disabled={busy} title="Print through the RawBT Android app">
              <Smartphone aria-hidden />
              RawBT
            </Button>
            <Button type="button" variant="outline" className="h-9 px-3" onClick={printBluetooth} disabled={busy || !hasBluetooth} title={hasBluetooth ? undefined : "Bluetooth printing needs Chrome or Edge"}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Bluetooth aria-hidden />}
              {printer ? `Print on ${printer}` : "Bluetooth printer"}
            </Button>
            <Button type="button" variant="outline" className="h-9 px-3" onClick={shareImage} disabled={busy}>
              <ImageIcon aria-hidden />
              Share image
            </Button>
          </div>
        </div>
        {(status || error) && (
          <p className={cn("text-sm", error ? "text-destructive" : "text-muted-foreground")} role="status" data-testid="receipt-status">
            {error ?? status}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          RawBT (Android): pair the printer in Android Bluetooth settings, choose it once in the RawBT app, set paper to 58 mm here, then tap RawBT.{" "}
          <a href={RAWBT_PLAY_URL} className="underline" target="_blank" rel="noreferrer">
            Get RawBT
          </a>
        </p>
        {!hasBluetooth && (
          <p className="text-xs text-muted-foreground">
            Bluetooth printing needs Chrome or Edge (Android, Windows, macOS). Otherwise use Print with the printer installed, or Share image to the printer&apos;s app.
          </p>
        )}
      </div>
      <div ref={receiptRef} className="rounded-xl border bg-muted/40 py-6 print:rounded-none print:border-0 print:bg-white print:p-0">
        <div className="mx-auto w-fit shadow-sm print:shadow-none">
          <ThermalReceipt data={data} paper={paper} />
        </div>
      </div>
    </div>
  );
}
