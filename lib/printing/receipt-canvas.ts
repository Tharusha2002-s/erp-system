import { PRINT_DOTS } from "./escpos";
import { businessContact, type ReceiptData } from "./receipt-data";

/**
 * Draws the shop receipt on a canvas at printer resolution (384 dots for
 * 58 mm, 576 for 80 mm), following the owner's design, for Bluetooth
 * printing and "share as image". Uses the page's fonts (Geist + Noto Sans
 * Sinhala), so Sinhala is shaped by the browser exactly as on screen.
 */

type Ctx = CanvasRenderingContext2D;

function fontFamily(): string {
  const style = getComputedStyle(document.documentElement);
  const latin = style.getPropertyValue("--font-geist-sans").trim();
  const sinhala = style.getPropertyValue("--font-noto-sinhala").trim();
  return [latin, sinhala, "sans-serif"].filter(Boolean).join(", ");
}

/**
 * The site's own web fonts (Geist, Noto Sans Sinhala), without next/font's
 * "… Fallback" faces: those point at local("Arial"), which Android phones
 * don't have, and asking for them makes document.fonts.load() reject with
 * "A network error occurred." (the receipt then never got drawn).
 */
export function webFontNames(cssValues: string[]): string[] {
  return cssValues
    .flatMap((value) => value.split(","))
    .map((name) => name.trim().replace(/^["']|["']$/g, ""))
    .filter((name) => name && !/fallback/i.test(name));
}

/**
 * Waits (at most 5 s) for the receipt fonts. Never fails: a font that can't
 * load leaves the next font in the list (Android's own Sinhala font) to draw
 * the text, which is better than no receipt at all.
 */
export async function loadReceiptFonts(): Promise<void> {
  const style = getComputedStyle(document.documentElement);
  const names = webFontNames([style.getPropertyValue("--font-geist-sans"), style.getPropertyValue("--font-noto-sinhala")]);
  const loads = names.flatMap((name) => [400, 600, 700, 800].map((weight) => document.fonts.load(`${weight} 20px "${name}"`, /sinhala/i.test(name) ? "සබන් පොල් තෙල්" : "Invoice 0123 TOTAL")));
  await Promise.race([Promise.allSettled([...loads, document.fonts.ready]), new Promise((resolve) => setTimeout(resolve, 5000))]);
}

const graphemes = (text: string) =>
  typeof Intl !== "undefined" && "Segmenter" in Intl ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map((s) => s.segment) : [...text];

/** Word wrap (breaking inside long words by grapheme, so Sinhala vowel signs stay attached). */
export function wrap(ctx: Pick<Ctx, "measureText">, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      if (ctx.measureText(word).width <= width) {
        line = word;
        continue;
      }
      line = "";
      for (const g of graphemes(word)) {
        if (ctx.measureText(line + g).width > width && line) {
          lines.push(line);
          line = g;
        } else line += g;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Renders the receipt; returns the canvas (height fitted to the content). */
export function drawReceipt(canvas: HTMLCanvasElement, data: ReceiptData, paper: 58 | 80): HTMLCanvasElement {
  const W = PRINT_DOTS[paper];
  const wide = paper === 80;
  const pad = 6;
  const inner = W - pad * 2;
  const family = fontFamily();
  // Larger type (owner's request): each piece of text still fits the paper,
  // a pair whose value would collide moves the value to its own line and a
  // narrow column cell shrinks to fit rather than overlap its neighbour.
  const size = wide ? { base: 30, small: 27, title: 50, heading: 38, shop: 36, total: 42 } : { base: 26, small: 25, title: 40, heading: 32, shop: 30, total: 36 };
  const gapX = 12;

  const run = (ctx: Ctx, draw: boolean): number => {
    let y = pad;
    const font = (px: number, weight = 400) => (ctx.font = `${weight} ${px}px ${family}`);
    const text = (t: string, x: number, align: CanvasTextAlign = "left") => {
      if (!draw) return;
      ctx.textAlign = align;
      ctx.fillText(t, x, y);
    };
    /** Sets the font, shrinking it (not below 60%) so `t` fits `maxWidth`. */
    const fit = (t: string, px: number, weight: number, maxWidth: number) => {
      font(px, weight);
      const width = ctx.measureText(t).width;
      if (width > maxWidth) font(Math.max(Math.floor(px * 0.6), Math.floor((px * maxWidth) / width)), weight);
    };
    const line = (gap: number, thickness: number, dash: number[] = []) => {
      y += gap;
      if (draw) {
        ctx.setLineDash(dash);
        ctx.lineWidth = thickness;
        ctx.beginPath();
        ctx.moveTo(pad, y);
        ctx.lineTo(W - pad, y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      y += gap;
    };
    const lines = (t: string, px: number, weight: number, align: CanvasTextAlign = "left", width = inner, x?: number) => {
      font(px, weight);
      for (const l of wrap(ctx, t, width)) {
        y += px * 1.25;
        text(l, x ?? (align === "center" ? W / 2 : align === "right" ? W - pad : pad), align);
      }
    };
    /** Label on the left, value on the right; the value drops to the next line when both don't fit. */
    const pair = (label: string, value: string, px: number, labelWeight: number, valueWeight: number) => {
      font(px, valueWeight);
      const valueWidth = ctx.measureText(value).width;
      font(px, labelWeight);
      const labelWidth = ctx.measureText(label).width;
      y += px * 1.3;
      text(label, pad);
      if (labelWidth + gapX + valueWidth > inner) y += px * 1.25;
      fit(value, px, valueWeight, inner);
      text(value, W - pad, "right");
    };

    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#000";
    ctx.strokeStyle = "#000";
    lines(data.business.name.toUpperCase(), size.title, 800, "center");
    for (const t of businessContact(data)) lines(t, size.small, 400, "center");
    line(10, 4);
    const isOrder = data.kind === "order";
    if (isOrder) {
      // T132: an order confirmation, never mistaken for a sales invoice.
      lines("ORDER CONFIRMATION", size.heading, 800, "center");
      lines("NOT A SALES INVOICE", size.base, 800, "center");
    } else {
      font(size.heading, 700);
      y += size.heading * 1.25;
      if (draw) {
        ctx.textAlign = "center";
        const spaced = "INVOICE".split("").join(" ");
        ctx.fillText(spaced, W / 2, y);
      }
    }
    if (data.voided) lines(isOrder ? "*** CANCELLED ***" : "*** VOID ***", size.heading, 800, "center");
    y += 6;
    pair(isOrder ? "Order No:" : "Invoice No:", data.number, size.base, 600, 400);
    pair(isOrder ? "Order Date:" : "Date Invoice:", data.date, size.base, 600, 400);
    if (data.time) pair("Time:", data.time, size.base, 600, 400);
    line(12, 2, [10, 7]);
    lines(isOrder ? "Order for:" : "Invoice to:", size.base, 400);
    lines(data.shop.name, size.shop, 700);
    for (const t of [data.shop.owner, data.shop.address, data.shop.phone]) if (t) lines(t, size.base, 400);
    line(8, 4);

    // Items
    if (wide) {
      // An order has no retail price column (T132).
      const cols = (isOrder ? [0.42, 0.16, 0.2, 0.22] : [0.3, 0.14, 0.17, 0.17, 0.22]).map((f) => f * inner);
      const last = cols.length - 1;
      const xs = cols.reduce<number[]>((acc, w, i) => [...acc, i === 0 ? pad : acc[i - 1] + cols[i - 1]], []);
      const cell = (t: string, i: number, weight: number) => {
        const right = i >= 2;
        fit(t, size.small, weight, cols[i] - 8);
        text(t, right ? (i === last ? W - pad : xs[i] + cols[i] - 8) : xs[i], right ? "right" : "left");
      };
      const headers = isOrder
        ? [
            ["Item", ""],
            ["Qty/", "Unit"],
            ["Unit", "Price"],
            ["Total", ""],
          ]
        : [
            ["Item", ""],
            ["Qty/", "Unit"],
            ["Unit", "Price"],
            ["Retail", "Price"],
            ["Total", ""],
          ];
      for (const row of [0, 1]) {
        y += size.small * 1.2;
        headers.forEach((h, i) => h[row] && cell(h[row], i, 700));
      }
      line(8, 3);
      for (const r of data.rows) {
        font(size.small, 400);
        const nameLines = wrap(ctx, r.name, cols[0] - 8);
        const top = y;
        nameLines.forEach((l, i) => {
          y = top + size.small * 1.3 * (i + 1);
          text(l, xs[0]);
        });
        y = top + size.small * 1.3;
        cell(`${r.qty} ${r.unit}`, 1, 400);
        cell(r.unitPrice, 2, 400);
        if (!isOrder) cell(r.retailPrice, 3, 400);
        cell(r.total, last, 400);
        y = top + size.small * 1.3 * Math.max(1, nameLines.length);
        line(6, 1, [2, 4]);
      }
    } else {
      font(size.small, 700);
      const totalWidth = ctx.measureText("Total").width;
      y += size.small * 1.3;
      text("Total", W - pad, "right");
      const head = isOrder ? "Item / Qty x Price" : "Item / Qty x Price (Retail)";
      fit(head, size.small, 700, inner - totalWidth - gapX);
      text(head, pad);
      line(8, 3);
      for (const r of data.rows) {
        lines(r.name, size.small, 700);
        const detail = isOrder ? `${r.qty} ${r.unit} x ${r.unitPrice}` : `${r.qty} ${r.unit} x ${r.unitPrice} (${r.retailPrice})`;
        font(size.small, 400);
        const rowTotalWidth = ctx.measureText(r.total).width;
        if (ctx.measureText(detail).width + gapX + rowTotalWidth <= inner) {
          y += size.small * 1.3;
          text(detail, pad);
        } else {
          lines(detail, size.small, 400);
          y += size.small * 1.3;
        }
        font(size.small, 400);
        text(r.total, W - pad, "right");
        line(6, 1, [2, 4]);
      }
    }

    pair("Total Products", String(data.productCount), size.base, 600, 700);
    line(4, 4);
    pair(isOrder ? "EXPECTED TOTAL" : "TOTAL", data.total, size.total, 800, 800);
    line(8, 3);
    if (!isOrder) {
      pair("Amount Paid", data.paid, size.base, 600, 400);
      pair("Outstanding Balance", data.outstanding, size.base, 600, 700);
      pair("Payment Status", data.paymentStatus, size.base, 600, 700);
      line(8, 3);
    }
    if (data.summary) {
      // T132: the delivery visit's payment summary.
      lines("PAYMENT SUMMARY", size.base, 800);
      pair("Previous Outstanding", data.summary.previous, size.base, 600, 400);
      pair("This Delivery", data.summary.total, size.base, 600, 400);
      pair("Total Payable", data.summary.payable, size.base, 700, 700);
      pair("Received Today", data.summary.received, size.base, 600, 400);
      pair("This Delivery Unpaid", data.summary.unpaid, size.base, 600, 400);
      pair("Final Outstanding", data.summary.final, Math.round((size.base + size.total) / 2), 800, 800);
      line(8, 3);
    }
    if (data.balance) {
      pair("Previous Balance", data.balance.previous, size.base, 600, 400);
      pair("Total Outstanding", data.balance.totalDue, Math.round((size.base + size.total) / 2), 800, 800);
      line(8, 3);
    }
    if (data.shopMargin) {
      pair("Est. Shop Margin", data.shopMargin, size.base, 600, 700);
      lines("If every item is sold at the retail prices above. An estimate.", size.small - 2, 400);
      line(8, 1, [2, 4]);
    }
    line(2, 2, [10, 7]);
    if (data.note) lines(data.note, size.small, 400);

    // Signature block
    y += 60;
    if (draw) {
      ctx.setLineDash([]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(W * 0.15, y);
      ctx.lineTo(W * 0.85, y);
      ctx.stroke();
    }
    y += 4;
    if (data.business.signatoryName) lines(data.business.signatoryName, size.base, 600, "center");
    if (data.business.signatoryTitle) lines(data.business.signatoryTitle.toUpperCase(), size.small, 700, "center");
    line(10, 2, [10, 7]);
    lines(data.business.footer, size.base + 2, 700, "center");
    return Math.ceil(y + pad + 10);
  };

  const measure = canvas.getContext("2d")!;
  canvas.width = W;
  const height = run(measure, false);
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, height);
  run(ctx, true);
  return canvas;
}
