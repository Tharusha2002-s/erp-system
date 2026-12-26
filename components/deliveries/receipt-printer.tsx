"use client";

import { type MouseEvent, type ReactNode, useEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { FileDown, Loader2, Printer, RotateCcw, Send } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { shareFile } from "@/lib/native/files";
import { isNativeApp } from "@/lib/native/platform";
import { printDocument } from "@/lib/native/print";
import { rasterJob, toMonochrome, trimBottom } from "@/lib/printing/escpos";
import { SETTLE_MS, decideTap, initialPrintState, printReducer, printerMayBeBusy, type TapIntent } from "@/lib/printing/print-job";
import { RAWBT_FEED_LINES, RAWBT_PLAY_STORE, bytesToBase64, isAndroid, rawbtIntentUrl, rawbtRoute, rawbtUri, type RawbtRoute } from "@/lib/printing/rawbt";
import { drawReceipt, loadReceiptFonts } from "@/lib/printing/receipt-canvas";
import { receiptProblem, type ReceiptData } from "@/lib/printing/receipt-data";
import { receiptPdf } from "@/lib/printing/receipt-pdf";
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

/** The receipt as printer pixels: 1 bit per dot (1 = black), blank bottom trimmed. */
async function rasterOf(data: ReceiptData, mm: 58 | 80) {
  await loadReceiptFonts();
  const canvas = drawReceipt(document.createElement("canvas"), data, mm);
  const image = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  const bits = toMonochrome(image.data, canvas.width, canvas.height);
  return { bits, width: canvas.width, height: trimBottom(bits, canvas.width / 8, canvas.height) };
}

/** Exactly the printer's black and white dots as a PNG (what RawBT prints when it gets the picture). */
function bitsToPng(bits: Uint8Array, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(width, height);
  const bytesPerRow = width / 8;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const black = bits[y * bytesPerRow + (x >> 3)] & (0x80 >> (x & 7));
      const i = (y * width + x) * 4;
      image.data[i] = image.data[i + 1] = image.data[i + 2] = black ? 0 : 255;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The receipt picture couldn't be created."))), "image/png"));
}

/** Wall-clock time of a tap, from the event itself (keeps render pure). */
const tapTime = (event: { timeStamp: number }) => Math.round(performance.timeOrigin + event.timeStamp);
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const clock = (ms: number) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));

/** One prepared print attempt: built fresh for every tap from the current receipt and paper. */
type Job = { id: number; paper: 58 | 80; route: RawbtRoute; href: string; png: File; rows: number };

/**
 * The shop receipt for the thermal printer (58 / 80 mm):
 *  - Print with RawBT (Android): the receipt as an ESC/POS raster image handed
 *    to the RawBT app, which connects to the printer and prints it. Short
 *    receipts travel inside the link (one tap); long ones as a picture file
 *    through the share list (choose RawBT). See lib/printing/rawbt.ts.
 *  - Retry / Print another copy: always a freshly prepared job; a double tap
 *    is ignored; another copy needs a second tap (lib/printing/print-job.ts).
 *  - Download receipt: a PDF as wide as the roll with the same 203 dpi image.
 *  - Browser print: fallback through the system print screen, receipt-sized.
 * Sinhala is drawn by the browser, never by the printer's fonts. RawBT does
 * not report back, so the page never says "printed", only "sent to RawBT".
 */
export function ReceiptPrinter({ data }: { data: ReceiptData }) {
  // Per-device choice (a phone may use 58 mm while the office uses 80 mm).
  const saved = useSyncExternalStore(noSubscription, savedPaper, () => null);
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
  const [state, dispatch] = useReducer(printReducer<Job>, undefined, initialPrintState<Job>);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [heightMm, setHeightMm] = useState(200);
  const [now, setNow] = useState(() => Date.now());
  const receiptRef = useRef<HTMLDivElement>(null);
  const dataProblem = receiptProblem(data);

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

  // Prepare a fresh job for each attempt (and when the paper changes), before the
  // tap: Android only opens another app straight from a tap, so the drawing
  // can't wait until then.
  const attempt = state.attempt;
  useEffect(() => {
    if (!android || dataProblem) return;
    let cancelled = false;
    (async () => {
      const { bits, width, height } = await rasterOf(data, paper);
      const base64 = bytesToBase64(rasterJob(bits, width, height, { feedLines: RAWBT_FEED_LINES }));
      const png = new File([await bitsToPng(bits, width, height)], `${data.number}-receipt.png`, { type: "image/png" });
      const fallback = new URL(window.location.href);
      fallback.searchParams.set("rawbt", "missing");
      const href = isNativeApp() ? rawbtUri(base64) : rawbtIntentUrl(base64, fallback.toString());
      return { id: attempt, paper, route: rawbtRoute(base64.length), href, png, rows: height } satisfies Job;
    })()
      .then((job) => {
        if (!cancelled) dispatch({ type: "prepared", attempt, job });
      })
      .catch((e: unknown) => {
        if (!cancelled) dispatch({ type: "prepare-failed", attempt, error: `The receipt couldn't be prepared (${errorText(e)}).` });
      });
    return () => {
      cancelled = true;
    };
  }, [android, data, paper, dataProblem, attempt]);

  // Re-render the busy hint as time passes (a copy soon after the last one).
  useEffect(() => {
    if (state.lastSentAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, [state.lastSentAt]);

  const job = state.job && state.job.paper === paper ? state.job : null;
  const view = { ...state, job };

  /** Should this tap send? Asks for a second tap before another copy. Returns the tap time when it sends. */
  const accept = (intent: TapIntent, event: { timeStamp: number }): number | null => {
    setNote(null);
    const at = tapTime(event);
    const decision = decideTap(view, intent, at);
    if (decision === "confirm") dispatch({ type: "ask-copy" });
    return decision === "send" ? at : null;
  };

  /** The hand-off bookkeeping: the job is used up and a fresh one is prepared for any later tap. */
  const recordSend = (at: number) => {
    dispatch({ type: "send", now: at });
    dispatch({ type: "prepare" });
  };

  const onDirect = (intent: TapIntent) => (event: MouseEvent<HTMLAnchorElement>) => {
    const at = job?.route === "direct" ? accept(intent, event) : null;
    if (at === null) {
      event.preventDefault();
      return;
    }
    // The link itself opens RawBT: the browser follows its href after this handler.
    // React re-renders before that (a microtask), and the send clears the job, so
    // recording the send here would turn the href into "#" first and RawBT would
    // never open. Record it just after the browser has followed the link instead.
    // RawBT gives no answer, so after a moment the hand-off counts as done; it
    // never blocks another print.
    window.setTimeout(() => {
      recordSend(at);
      window.setTimeout(() => dispatch({ type: "settled", now: Date.now() }), SETTLE_MS);
    }, 0);
  };

  const sharePicture = (intent: TapIntent, event: { timeStamp: number }) => {
    const picture = job?.png;
    const at = picture ? accept(intent, event) : null;
    if (!picture || at === null) return;
    recordSend(at); // the share list is opened by code below, not by a link: nothing to wait for
    const shared = isNativeApp()
      ? shareFile(picture, picture.name, data.number)
      : navigator.canShare?.({ files: [picture] })
        ? navigator.share({ files: [picture], title: data.number })
        : Promise.reject(new Error("This browser can't hand a picture to RawBT. Use Download receipt and open the PDF in RawBT."));
    shared.then(
      () => dispatch({ type: "settled", now: Date.now() }),
      (e: unknown) => {
        dispatch({ type: "cancelled" });
        if (!/abort|cancel/i.test(errorText(e))) setNote({ text: `Couldn't hand the receipt to RawBT: ${errorText(e)}`, error: true });
      },
    );
  };

  const printBrowser = () => {
    if (isNativeApp()) {
      void printDocument({ name: data.number, widthMm: paper, heightMm }).catch((e: unknown) => setNote({ text: errorText(e), error: true }));
      return;
    }
    window.print();
  };

  const downloadReceipt = async () => {
    setNote(null);
    if (dataProblem) return setNote({ text: dataProblem, error: true });
    setBusy(true);
    try {
      const { bits, width, height } = await rasterOf(data, paper);
      const pdf = receiptPdf(bits, width, height, paper, `${data.number} receipt`);
      const blob = new Blob([pdf as BlobPart], { type: "application/pdf" });
      const fileName = `${data.number}-receipt-${paper}mm.pdf`;
      if (isNativeApp()) {
        await shareFile(blob, fileName, data.number);
        setNote({ text: "Receipt PDF ready: save it, or choose RawBT to print it." });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        setNote({ text: `Receipt PDF downloaded (${paper} mm wide).` });
      }
    } catch (e) {
      const message = errorText(e);
      if (!/abort|cancel/i.test(message)) setNote({ text: `The receipt PDF couldn't be created (${message}). Try again.`, error: true });
    } finally {
      setBusy(false);
    }
  };

  // ------------------------------------------------------------ what to show
  const sent = state.copies > 0;
  const preparing = !job && state.phase !== "failed";
  const busyPrinter = printerMayBeBusy(view, now);
  let status: { text: string; error?: boolean; install?: boolean } | null = null;
  if (dataProblem) status = { text: dataProblem, error: true };
  else if (rawbtMissing && !sent)
    status = {
      text: "Could not open RawBT: it isn't installed on this phone. Install it from Google Play, set it up once (see “Set up RawBT” below), then tap Print with RawBT.",
      error: true,
      install: true,
    };
  else if (state.phase === "failed") status = { text: `Printing attempt failed. ${state.error ?? ""} Retry is available.`, error: true };
  else if (state.phase === "sending") status = { text: job?.route === "picture" || state.job?.route === "picture" ? "Opening the share list… choose RawBT." : "Opening RawBT…" };
  else if (state.confirmCopy)
    status = { text: `Print another copy? Tap “Tap again to print” to confirm.${busyPrinter ? " The printer may still be busy with the last copy: wait until it stops." : ""}` };
  else if (sent && state.lastSentAt !== null)
    status = {
      text: `Sent to RawBT at ${clock(state.lastSentAt)}${state.copies > 1 ? ` (${state.copies} sends)` : ""}. Check your printer. RawBT doesn't report back to this page, so it can't confirm the receipt printed.`,
    };
  else if (android && preparing) status = { text: "Preparing receipt…" };
  const shown: { text: string; error?: boolean; install?: boolean } | null = note ?? status;

  const linkClass = (primary: boolean, disabled: boolean) =>
    cn(
      "inline-flex h-10 items-center gap-2 rounded-lg px-4 text-sm font-medium [&_svg]:size-4",
      primary ? "bg-primary text-primary-foreground hover:bg-primary/90" : "border bg-background hover:bg-muted",
      disabled && "opacity-60",
    );

  /** A RawBT action: a link for the one-tap route, a button for the picture route. */
  const rawbtAction = (intent: TapIntent, label: string, icon: ReactNode, primary: boolean, testId: string) =>
    job?.route === "picture" ? (
      <Button key={testId} type="button" variant={primary ? "default" : "outline"} className="h-10 px-4" onClick={(event) => sharePicture(intent, event)} disabled={!job} data-testid={testId} data-route="picture">
        {icon}
        {label}
      </Button>
    ) : (
      <a key={testId} href={job?.href ?? "#"} onClick={onDirect(intent)} aria-disabled={!job} className={linkClass(primary, !job)} data-testid={testId} data-route="direct">
        {icon}
        {label}
      </a>
    );

  const spinner = <Loader2 className="animate-spin" aria-hidden />;

  return (
    <div className="flex flex-col gap-4">
      <style>{`@page { size: ${paper}mm ${heightMm}mm; margin: 0; }`}</style>
      <div
        className="flex flex-col gap-3 rounded-xl border bg-card p-3 print:hidden"
        data-testid="receipt-toolbar"
        data-print-phase={state.phase}
        data-print-copies={state.copies}
        data-job-id={job?.id ?? ""}
        data-job-rows={job?.rows ?? ""}
      >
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
          {android && state.phase === "failed" && (
            <Button type="button" className="h-10 px-4" onClick={() => dispatch({ type: "prepare" })} data-testid="receipt-retry-prepare">
              <RotateCcw aria-hidden />
              Retry
            </Button>
          )}
          {android && state.phase !== "failed" && !sent && rawbtAction("print", "Print with RawBT", preparing || state.phase === "sending" ? spinner : <Send aria-hidden />, true, "receipt-rawbt")}
          {android && state.phase !== "failed" && sent && (
            <>
              {rawbtAction("copy", state.confirmCopy ? "Tap again to print" : "Print another copy", preparing ? spinner : <Send aria-hidden />, true, "receipt-rawbt-copy")}
              {state.confirmCopy ? (
                <Button type="button" variant="outline" className="h-10 px-4" onClick={() => dispatch({ type: "cancel-copy" })}>
                  Cancel
                </Button>
              ) : (
                rawbtAction("retry", "Nothing printed? Retry", <RotateCcw aria-hidden />, false, "receipt-rawbt-retry")
              )}
            </>
          )}
          <Button type="button" variant={android ? "outline" : "default"} className="h-10 px-4" onClick={downloadReceipt} disabled={busy}>
            {busy ? spinner : <FileDown aria-hidden />}
            Download receipt
          </Button>
          <Button type="button" variant="ghost" className="h-10 px-3 text-muted-foreground" onClick={printBrowser} data-testid="receipt-browser-print">
            <Printer aria-hidden />
            Browser print
          </Button>
        </div>

        {shown && (
          <p className={cn("text-sm", shown.error ? "text-destructive" : "text-muted-foreground")} role="status" data-testid="receipt-status">
            {shown.text}
            {shown.install && (
              <>
                {" "}
                <a href={RAWBT_PLAY_STORE} target="_blank" rel="noopener noreferrer" className="font-medium underline">
                  Get RawBT on Google Play
                </a>
              </>
            )}
          </p>
        )}
        {android && sent && (
          <p className="text-xs text-muted-foreground" data-testid="receipt-sent-help">
            RawBT didn&apos;t come up? Check it is installed (
            <a href={RAWBT_PLAY_STORE} target="_blank" rel="noopener noreferrer" className="underline">
              Google Play
            </a>
            ) and tap Retry. Bottom of the receipt missing? See “If it doesn&apos;t print” below.
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {android
            ? job?.route === "picture"
              ? "This receipt is long, so it goes to RawBT as a picture: Android shows the share list, choose RawBT. Sinhala prints exactly as shown."
              : "Print with RawBT sends the receipt to the printer as a picture, so Sinhala prints exactly as shown. Download receipt saves the same receipt as a PDF."
            : "Print with RawBT appears on an Android phone. Here you can download the receipt as a PDF or use Browser print."}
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

/** One-time RawBT setup and what to do when nothing (or not everything) prints. */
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
            <li>Load 58 mm paper (shiny side towards the print head) and turn the printer on.</li>
            <li>
              Android <span className="font-medium text-foreground">Settings → Bluetooth</span>: pair <span className="font-medium text-foreground">MA200U-2A47</span> (PIN 0000 or 1234 if it asks).
            </li>
            <li>
              RawBT → settings → connection: <span className="font-medium text-foreground">Bluetooth</span> (classic) → MA200U-2A47. Use Bluetooth LE only if classic doesn&apos;t connect.
            </li>
            <li>
              RawBT printer: driver <span className="font-medium text-foreground">ESC general</span>, 203 dpi, <span className="font-medium text-foreground">58 mm paper, 384 dots</span>, image command
              GS v 0. Do RawBT&apos;s test print.
            </li>
            <li>
              RawBT connection: <span className="font-medium text-foreground">wait before disconnect 10 seconds</span>, so the end of the receipt reaches the printer.
            </li>
            <li>
              Here, set <span className="font-medium text-foreground">Paper</span> to <span className="font-medium text-foreground">58 mm</span> (remembered on this phone).
            </li>
          </ol>
        </div>
        <div>
          <p className="font-medium text-foreground">If it doesn&apos;t print</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>Nothing happened: tap Retry. RawBT shows its own connection error if the printer is off, out of range or busy.</li>
            <li>
              <span className="font-medium text-foreground">Bottom of the receipt missing</span>: in RawBT set the <span className="font-medium text-foreground">wait before disconnect</span> to 10 s
              and use classic Bluetooth, not Bluetooth LE; turn the printer off and on, then Retry.
            </li>
            <li>
              <span className="font-medium text-foreground">Next print starts with strange lines or part of the last receipt</span>: the last one was cut off and the printer kept
              the rest. Turn the printer off and on, then print again.
            </li>
            <li>Second copy didn&apos;t print: wait until the printer stops, then Print another copy and tap again to confirm.</li>
            <li>Only one app can be connected to the printer at a time: close other printer apps.</li>
            <li>Blank paper: the roll is upside down. Faded print: charge the printer. Light blinking: paper out or lid open.</li>
            <li>RawBT doesn&apos;t report back to this page, so check the receipt before printing again.</li>
          </ul>
        </div>
      </div>
    </details>
  );
}
