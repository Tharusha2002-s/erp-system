/**
 * The thermal receipt as a PDF (pure, no browser APIs): one page exactly as
 * wide as the paper roll (58 or 80 mm) and as tall as the receipt, holding
 * the same 1-bit, 203 dpi image the printer receives. Sinhala is already
 * drawn into the image, so no font is embedded and nothing can render
 * differently on another device.
 */

const MM_TO_PT = 72 / 25.4;
const DOTS_PER_MM = 8; // 203 dpi
const MARGIN_MM = 2; // top and bottom

const fmt = (n: number) => (Math.round(n * 1000) / 1000).toString();

/** Escapes a string for a PDF literal string (ASCII only; others become "?"). */
function pdfString(text: string): string {
  return `(${text.replace(/[^\x20-\x7e]/g, "?").replace(/([\\()])/g, "\\$1")})`;
}

/**
 * bits: 1 bit per pixel, MSB first, 1 = black (the ESC/POS raster rows),
 * widthDots a multiple of 8. Returns the PDF bytes.
 */
export function receiptPdf(bits: Uint8Array, widthDots: number, heightDots: number, paperMm: 58 | 80, title: string): Uint8Array {
  if (widthDots % 8 !== 0 || heightDots < 1) throw new Error("Invalid receipt image size.");
  const bytesPerRow = widthDots / 8;
  if (bits.length < bytesPerRow * heightDots) throw new Error("Receipt image data is incomplete.");
  const pageW = paperMm * MM_TO_PT;
  const imageW = (widthDots / DOTS_PER_MM) * MM_TO_PT;
  const imageH = (heightDots / DOTS_PER_MM) * MM_TO_PT;
  const pageH = imageH + 2 * MARGIN_MM * MM_TO_PT;
  const x = (pageW - imageW) / 2;
  const y = MARGIN_MM * MM_TO_PT;

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: Uint8Array | string) => {
    const bytes = typeof part === "string" ? encoder.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (n: number, body: string) => {
    offsets[n] = length;
    push(`${n} 0 obj\n${body}\nendobj\n`);
  };

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  object(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(pageW)} ${fmt(pageH)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  // DeviceGray 1-bit: 0 = black, so /Decode [1 0] maps our 1 (black) to black.
  const image = bits.subarray(0, bytesPerRow * heightDots);
  offsets[4] = length;
  push(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${widthDots} /Height ${heightDots} /ColorSpace /DeviceGray /BitsPerComponent 1 /Decode [1 0] /Interpolate false /Length ${image.length} >>\nstream\n`,
  );
  push(image);
  push("\nendstream\nendobj\n");
  const content = `q ${fmt(imageW)} 0 0 ${fmt(imageH)} ${fmt(x)} ${fmt(y)} cm /Im0 Do Q`;
  object(5, `<< /Length ${encoder.encode(content).length} >>\nstream\n${content}\nendstream`);
  object(6, `<< /Title ${pdfString(title)} /Producer (Retail Distribution ERP) >>`);

  const xref = length;
  let table = `xref\n0 7\n0000000000 65535 f \n`;
  for (let n = 1; n <= 6; n++) table += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  push(`${table}trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}
