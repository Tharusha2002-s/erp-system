"use client";

import { type MouseEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Bluetooth, FileDown, Image as ImageIcon, Loader2, Printer, Send } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { shareFile } from "@/lib/native/files";
import { isNativeApp } from "@/lib/native/platform";
import { printDocument } from "@/lib/native/print";
import { bluetoothAvailable, connectPrinter, connectedPrinterName, disconnectPrinter, paperForPrinter, printerErrorMessage, sendToPrinter } from "@/lib/printing/bluetooth";
import { rasterJob, toMonochrome, trimBottom } from "@/lib/printing/escpos";
import { RAWBT_MAX_BASE64, RAWBT_PLAY_STORE, bytesToBase64, isAndroid, rawbtIntentUrl, rawbtUri } from "@/lib/printing/rawbt";
import { drawReceipt, loadReceiptFonts } from "@/lib/printing/receipt-canvas";
import { receiptProblem, type ReceiptData } from "@/lib/printing/receipt-data";
import { receiptPdf } from "@/lib/printing/receipt-pdf";
import { ThermalReceipt } from "./thermal-receipt";

const STORAGE_KEY = "receipt-paper-mm";
const noSubscription = () => () => {};
/** How long to wait for Android to switch to RawBT before saying it didn't open. */
const RAWBT_OPEN_TIMEOUT_MS = 3000;

function savedPaper(): 58 | 80 | null {
  try {
    const saved = Number(localStorage.getItem(STORAGE_KEY));
    return saved === 58 || saved === 80 ? saved : null;
  } catch {
    return null; // storage unavailable: keep the business default
  }
}

/** The receipt as printer pixels: 1 bit per dot, blank bottom trimmed. */
async function rasterOf(data: ReceiptData, mm: 58 | 80) {
  await loadReceiptFonts();
  const canvas = drawReceipt(document.createElement("canvas"), data, mm);
  const image = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  const bits = toMonochrome(image.data, canvas.width, canvas.height);
  return { canvas, bits, width: canvas.width, height: trimBottom(bits, canvas.width / 8, canvas.height) };
}

type Problem = { text: string; installRawbt?: boolean };
type RawbtLink = { href: string; paper: 58 | 80 } | { error: string; paper: 58 | 80 };

/**
 * Shop receipt for the portable thermal printer:
 *  - RawBT (Android): the receipt as an ESC/POS image handed to the RawBT app,
 *    which owns the Bluetooth connection to the printer;
 *  - Print: the system print screen, page sized to the receipt (not A4);
 *  - Bluetooth: straight to a BLE ESC/POS printer (Chrome / Edge / the app);
 *  - PDF and Share image: the same 203 dpi picture the printer receives.
 * Sinhala is drawn by the browser in every case, never by the printer's fonts.
 */
export function ReceiptPrinter({ data }: { data: ReceiptData }) {
  // Per-device choice (a phone may use 58 mm while the office uses 80 mm).
  const saved = useSyncExternalStore(noSubscription, savedPaper, () => null);
  const hasBluetooth = useSyncExternalStore(noSubscription, bluetoothAvailable, () => false);
  const connected = useSyncExternalStore(noSubscription, connectedPrinterName, () => null);
  const android = useSyncExternalStore(
    noSubscription,
    () => isAndroid(navigator.userAgent),
    () => false,
  );
  // Chrome came back here because RawBT isn't installed (intent fallback address).
  const rawbtMissing = useSyncExternalStore(
    noSubscription,
    () => new URLSearchParams(window.location.search).get("rawbt") === "missing",
    () => false,
  );
  const [chosen, setChosen] = useState<58 | 80 | null>(null);
  const paper = chosen ?? saved ?? data.paper;
  const [status, setStatus] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [connectedNow, setPrinter] = useState<string | null>(null);
  const printer = connectedNow ?? connected;
  const [rawbt, setRawbt] = useState<RawbtLink | null>(null);
  const [sentAt, setSentAt] = useState<string | null>(null);
  const [heightMm, setHeightMm] = useState(200);
  const receiptRef = useRef<HTMLDivElement>(null);
  const dataProblem = receiptProblem(data);
  const shownProblem: Problem | null =
    problem ??
    (rawbtMissing
      ? { text: "RawBT is not installed on this phone. Install it from Google Play, set it up once (see “Set up RawBT” below), then tap Print with RawBT again.", installRawbt: true }
      : null);

  const choose = (mm: 58 | 80) => {
    setChosen(mm);
    try {
      localStorage.setItem(STORAGE_KEY, String(mm));
    } catch {
      // ignore
    }
  };

  // The printed page is exactly the receipt: paper width x receipt height, no margins
  // (also when printing from the browser menu), so no A4 page and no blank pages.
  useEffect(() => {
    const el = receiptRef.current?.querySelector<HTMLElement>("[data-testid=thermal-receipt]");
    if (!el) return;
    const measure = () => setHeightMm(Math.ceil((el.getBoundingClientRect().height * 25.4) / 96) + 4);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [paper]);

  // Build the RawBT link ahead of the tap: Android only opens another app from a
  // direct tap, so the (slow) drawing can't happen after it.
  useEffect(() => {
    if (!android || dataProblem) return;
    let cancelled = false;
    rasterOf(data, paper)
      .then(({ bits, width, height }) => {
        const base64 = bytesToBase64(rasterJob(bits, width, height));
        if (cancelled) return;
        if (base64.length > RAWBT_MAX_BASE64) {
          setRawbt({ paper, error: "This receipt is too long to send to RawBT in one go. Use Download PDF and print the PDF from RawBT." });
          return;
        }
        const fallback = new URL(window.location.href);
        fallback.searchParams.set("rawbt", "missing");
        setRawbt({ paper, href: isNativeApp() ? rawbtUri(base64) : rawbtIntentUrl(base64, fallback.toString()) });
      })
      .catch((e: unknown) => {
        if (!cancelled) setRawbt({ paper, error: `The receipt image couldn't be created (${e instanceof Error ? e.message : String(e)}). Reload the page and try again.` });
      });
    return () => {
      cancelled = true;
    };
  }, [android, data, paper, dataProblem]);

  // Leaving the page releases a directly connected printer for RawBT and other apps.
  useEffect(() => {
    const release = () => void disconnectPrinter();
    window.addEventListener("pagehide", release);
    return () => {
      window.removeEventListener("pagehide", release);
      release();
    };
  }, []);

  const rawbtReady = rawbt && rawbt.paper === paper ? rawbt : null;

  const onRawbt = (event: MouseEvent<HTMLAnchorElement>) => {
    setProblem(null);
    if (dataProblem || !rawbtReady || "error" in rawbtReady) {
      event.preventDefault();
      setProblem({ text: dataProblem ?? (rawbtReady && "error" in rawbtReady ? rawbtReady.error : "The receipt is still being prepared. Try again in a moment.") });
      return;
    }
    if (sentAt && !window.confirm(`This receipt was already sent to RawBT at ${sentAt}. Print another copy?`)) {
      event.preventDefault();
      return;
    }
    // A Bluetooth LE printer takes one connection: let RawBT have it.
    void disconnectPrinter();
    setPrinter(null);
    const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
    setSentAt(time);
    setStatus("Opening RawBT… RawBT connects to the printer and prints. It does not report back to this page, so check the printed receipt.");
    // If Android never switches to RawBT, say so instead of pretending it printed.
    let left = false;
    const away = () => {
      left = true;
    };
    document.addEventListener("visibilitychange", away, { once: true });
    window.addEventListener("blur", away, { once: true });
    window.setTimeout(() => {
      document.removeEventListener("visibilitychange", away);
      window.removeEventListener("blur", away);
      if (left) {
        setStatus(`Sent to RawBT at ${time} (${paper} mm). Check the printed receipt. Nothing printed? See “If it doesn't print” below, then tap Print with RawBT again.`);
        return;
      }
      setStatus(null);
      setProblem({ text: "RawBT didn't open. Make sure RawBT is installed and set up (see below), then try again.", installRawbt: true });
    }, RAWBT_OPEN_TIMEOUT_MS);
  };

  const printSystem = () => {
    if (isNativeApp()) {
      // Android print screen with the paper set to the receipt (also "Save as PDF").
      void printDocument({ name: data.number, widthMm: paper, heightMm }).catch((e: unknown) => setProblem({ text: e instanceof Error ? e.message : String(e) }));
      return;
    }
    window.print();
  };

  const printBluetooth = async () => {
    setProblem(null);
    if (dataProblem) return setProblem({ text: dataProblem });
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
      const { bits, width, height } = await rasterOf(data, mm);
      await sendToPrinter(rasterJob(bits, width, height), (f) => setStatus(`Printing on ${name}… ${Math.round(f * 100)}%`));
      setStatus(`Sent to ${name} (${mm} mm).`);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setStatus(null);
      setProblem({ text: /cancel|chosen|NotFoundError/i.test(message) ? "No printer was chosen." : printerErrorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const deliver = async (blob: Blob, fileName: string, done: string) => {
    const file = new File([blob], fileName, { type: blob.type });
    if (isNativeApp()) {
      await shareFile(blob, file.name, data.number);
      setStatus("Shared. Choose RawBT (or your printer app) to print it.");
    } else if (blob.type === "image/png" && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: data.number });
      setStatus("Shared. Choose RawBT (or your printer app) to print it.");
    } else {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setStatus(done);
    }
  };

  const withBusy = async (work: () => Promise<void>) => {
    setProblem(null);
    if (dataProblem) return setProblem({ text: dataProblem });
    setBusy(true);
    try {
      await work();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (!/abort|cancel/i.test(message)) setProblem({ text: message });
    } finally {
      setBusy(false);
    }
  };

  const shareImage = () =>
    withBusy(async () => {
      const { canvas } = await rasterOf(data, paper);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't create the image."))), "image/png"));
      await deliver(blob, `${data.number}.png`, "Image saved. Print it from RawBT or your printer's app.");
    });

  const downloadPdf = () =>
    withBusy(async () => {
      const { bits, width, height } = await rasterOf(data, paper);
      const pdf = receiptPdf(bits, width, height, paper, `${data.number} receipt`);
      await deliver(new Blob([pdf as BlobPart], { type: "application/pdf" }), `${data.number}-receipt-${paper}mm.pdf`, `Receipt PDF saved (${paper} mm wide).`);
    });

  return (
    <div className="flex flex-col gap-4">
      <style>{`@page { size: ${paper}mm ${heightMm}mm; margin: 0; }`}</style>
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
          <span className="text-xs text-muted-foreground">{paper === 58 ? "HPRT HM-A200U and other 58 mm printers (48 mm print)" : "80 mm printers (72 mm print)"}</span>
        </div>

        <div className="flex flex-wrap gap-2">
          {android && (
            <a
              href={rawbtReady && "href" in rawbtReady ? rawbtReady.href : "#"}
              onClick={onRawbt}
              aria-disabled={!rawbtReady}
              className={cn(
                "inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 [&_svg]:size-4",
                !rawbtReady && "opacity-60",
              )}
              data-testid="receipt-rawbt"
            >
              {rawbtReady ? <Send aria-hidden /> : <Loader2 className="animate-spin" aria-hidden />}
              {sentAt ? "Print again with RawBT" : "Print with RawBT"}
            </a>
          )}
          <Button type="button" variant={android ? "outline" : "default"} className="h-9 px-3" onClick={printSystem} disabled={busy}>
            <Printer aria-hidden />
            Print
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-9 px-3"
            onClick={printBluetooth}
            disabled={busy || !hasBluetooth}
            title={hasBluetooth ? undefined : "Bluetooth printing needs Chrome or Edge"}
          >
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Bluetooth aria-hidden />}
            {printer ? `Print on ${printer}` : "Bluetooth printer"}
          </Button>
          <Button type="button" variant="outline" className="h-9 px-3" onClick={downloadPdf} disabled={busy}>
            <FileDown aria-hidden />
            Download PDF
          </Button>
          <Button type="button" variant="outline" className="h-9 px-3" onClick={shareImage} disabled={busy}>
            <ImageIcon aria-hidden />
            Share image
          </Button>
        </div>

        {(status || shownProblem || dataProblem) && (
          <p className={cn("text-sm", shownProblem || dataProblem ? "text-destructive" : "text-muted-foreground")} role="status" data-testid="receipt-status">
            {shownProblem?.text ?? dataProblem ?? status}
            {shownProblem?.installRawbt && (
              <>
                {" "}
                <a href={RAWBT_PLAY_STORE} target="_blank" rel="noopener noreferrer" className="font-medium underline">
                  Get RawBT on Google Play
                </a>
              </>
            )}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {android
            ? "Print with RawBT sends the receipt as a picture (Sinhala prints exactly as shown). Print opens Android's print screen: choose the RawBT printer and 58 mm paper there, not A4."
            : "On an Android phone, Print with RawBT appears here. On this device use Print with the printer installed, Bluetooth printer (Chrome or Edge), or Download PDF."}
        </p>
        <RawbtHelp />
      </div>
      <div ref={receiptRef} className="rounded-xl border bg-muted/40 py-6 print:rounded-none print:border-0 print:bg-white print:p-0">
        <div className="mx-auto w-fit shadow-sm print:shadow-none">
          <ThermalReceipt data={data} paper={paper} />
        </div>
      </div>
    </div>
  );
}

/** One-time RawBT setup and what to do when nothing prints. */
function RawbtHelp() {
  return (
    <details className="rounded-lg border bg-muted/30 px-3 py-2 text-sm" data-testid="rawbt-help">
      <summary className="cursor-pointer font-medium">Set up RawBT (one time) · If it doesn&apos;t print</summary>
      <div className="mt-2 flex flex-col gap-3 text-muted-foreground">
        <div>
          <p className="font-medium text-foreground">One-time setup on the phone</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5">
            <li>
              Install <span className="font-medium text-foreground">RawBT</span> from Google Play (“RawBT inkless print service”).
            </li>
            <li>Load 58 mm paper and turn the printer on (charged, lid closed).</li>
            <li>
              Android <span className="font-medium text-foreground">Settings → Bluetooth</span>: pair <span className="font-medium text-foreground">MA200U-2A47</span> (PIN 0000 or 1234 if it asks).
            </li>
            <li>
              Open RawBT → settings → connection: choose <span className="font-medium text-foreground">Bluetooth</span> and select MA200U-2A47. If it isn&apos;t listed or won&apos;t connect, choose{" "}
              <span className="font-medium text-foreground">Bluetooth LE</span> instead.
            </li>
            <li>
              In RawBT choose an <span className="font-medium text-foreground">ESC/POS</span> printer profile with{" "}
              <span className="font-medium text-foreground">58 mm paper (48 mm / 384 dots print width)</span>, then use RawBT&apos;s own test print.
            </li>
            <li>
              For the Print button (Android print screen): Settings → Connected devices → Printing → turn on <span className="font-medium text-foreground">RawBT print service</span>. In the print
              screen pick the RawBT printer and the 58 mm paper size, never A4.
            </li>
          </ol>
        </div>
        <div>
          <p className="font-medium text-foreground">If it doesn&apos;t print</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>RawBT shows a connection error: turn Bluetooth on, keep the printer within 1–2 m, turn the printer off and on, then tap Print with RawBT again.</li>
            <li>Only one app can be connected to the printer. If you used “Bluetooth printer” on this page, leave the page or reload it so RawBT can connect.</li>
            <li>Blank or faded paper: the roll may be in upside down (thermal side must face the print head) or the battery is low.</li>
            <li>Paper out or lid open: the printer light blinks; load paper, close the lid, print again.</li>
            <li>Text too small or cut off: RawBT&apos;s paper width must be 58 mm, and this page&apos;s Paper must be 58 mm.</li>
            <li>RawBT doesn&apos;t report back to this page, so check the receipt before printing again; this page asks before sending a second copy.</li>
          </ul>
        </div>
      </div>
    </details>
  );
}
