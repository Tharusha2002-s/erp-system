# Printing receipts on the HPRT HM-A200U with RawBT (Android)

The guide for the owner's printer: **HPRT MA200U-2A47 (HM-A200U)**: 58 mm paper, 48 mm (384 dots) print width, 203 dpi, ESC/POS, Bluetooth 4.0 / LE.

## How printing works

| Button on the receipt page | What happens | Use it for |
|---|---|---|
| **Print with RawBT** (Android only) | The page draws the receipt as a black-and-white picture at printer resolution (384 dots for 58 mm) and hands it to RawBT as ESC/POS raster data. RawBT connects to the printer over Bluetooth and prints it. | Everyday printing on the phone. Sinhala always prints correctly because the printer receives a picture, not text. |
| **Print** | Android's print screen. The page is exactly receipt-sized (58 mm × receipt length), never A4. | Printing through the RawBT print service, or "Save as PDF". |
| **Bluetooth printer** | The page connects to the printer itself (Chrome or the app), without RawBT. | A backup when RawBT isn't available. |
| **Download PDF** | A PDF one page long, 58 mm wide, holding the same picture the printer gets. | Keeping a copy, WhatsApp, or opening it in RawBT. |
| **Share image** | The same picture as a PNG. | Sending it to RawBT or another printer app. |

The A4 invoice (office printer, A4 PDF) is still under **Delivery → A4 invoice**, with **Print A4 / Save PDF**. The A4 page links to the **Thermal receipt (58 mm)**, and the receipt page links back to the A4 invoice.

The receipt and every printout are built only from the shop-facing invoice data. Buying prices, batch costs, COGS, company profit and internal notes are never read for it, so they can't appear on it.

## One-time setup (manual steps on the phone)

Menu names can differ a little between RawBT versions. Look for the closest match.

1. **Install RawBT.** In Google Play, search for "RawBT" ("RawBT inkless print service", by 402d) and install it.
2. **Prepare the printer.** Charge it, load the 58 mm roll with the shiny (thermal) side facing the print head, close the lid and turn it on.
3. **Pair the printer with the phone.** Go to Android **Settings → Connected devices (or Bluetooth) → Pair new device** and choose **MA200U-2A47**. If it asks for a PIN, try **0000**, then **1234**.
4. **Choose the printer in RawBT.**
   - Open RawBT and go to **Settings → Connection** (or "Printer connection").
   - Choose **Bluetooth** and select **MA200U-2A47**.
   - If the printer isn't listed, or RawBT shows a connection error, choose **Bluetooth LE (BLE)** instead and select the printer again. The HM-A200U is a Bluetooth 4.0 / LE printer.
   - Allow the Bluetooth (and, on Android 11 or older, location) permission when RawBT asks. Android needs it to see Bluetooth printers.
5. **Set the paper in RawBT.** In RawBT's printer settings, choose an **ESC/POS** printer with **58 mm** paper. The print width is **48 mm / 384 dots**.
6. **Test RawBT on its own.** Use RawBT's own **test print**. If that doesn't print, fix the connection in RawBT first (see "If it doesn't print").
7. **Optional: the Print button route.**
   - Go to Android **Settings → Connected devices → Connection preferences → Printing** and turn on **RawBT print service**.
   - In the print screen, pick the **RawBT** printer and the **58 mm** paper size (not A4).
8. **In the ERP,** open any delivery → **Print receipt** and set **Paper** to **58 mm**. The phone remembers this. You can also set **Settings → Receipt paper width → 58 mm** so every device starts at 58 mm.

## Printing a receipt

1. Open the delivery and tap **Print receipt**.
2. Check the preview on screen: shop, items, totals, paid and outstanding.
3. Tap **Print with RawBT**. Android switches to RawBT, and RawBT connects and prints.
4. Look at the printed receipt. RawBT doesn't tell the ERP whether it printed, so the page says **"Sent to RawBT"**, never "printed".
5. If you tap Print with RawBT again, the page asks first: "This receipt was already sent to RawBT at hh:mm. Print another copy?" This prevents duplicate receipts.

## If it doesn't print

| What you see | What to do |
|---|---|
| "RawBT didn't open" on the page | RawBT isn't installed or is disabled. Install or enable it (the page has a Google Play link), then tap again. |
| "RawBT is not installed on this phone" | Chrome found no RawBT. Install it from Google Play and do the one-time setup. |
| RawBT says it can't connect | Turn Bluetooth on, keep the printer within 1–2 m, turn the printer off and on, then print again. Try the other connection type in RawBT (Bluetooth ↔ Bluetooth LE). |
| RawBT can't connect after you used "Bluetooth printer" on the page | Only one app can be connected to the printer. The page lets go of the printer when you tap Print with RawBT or leave the page. If it's still busy, reload the page or turn the printer off and on. |
| Blank paper | The roll is in the wrong way round. Turn it so the shiny side faces the print head. |
| Faded print | Battery low: charge the printer. |
| Printer light blinking, nothing prints | Out of paper or lid open: load paper, close the lid, print again. |
| Text tiny, or an A4 page in the print screen | You used **Print** with A4 selected. Choose the RawBT printer and the 58 mm paper size, or use **Print with RawBT**. |
| Right side cut off | The page's Paper is set to 80 mm. Choose **58 mm**. |

## Tests

**Automated** (run on every change; they don't need the printer):

- Unit tests (`npm run test:unit`, `tests/unit/printing-export.test.ts`):
  - the receipt data has no cost, batch, COGS or supplier field;
  - the shop margin follows the Settings switch, and a void receipt shows none;
  - an empty or broken invoice is refused;
  - the RawBT link format (package `ru.a402d.rawbtprinter`, `rawbt:base64,`, fallback page) and the base64 of the ESC/POS job;
  - the receipt PDF: one page, 58 mm wide, 48 mm image at 5 mm margins, 1-bit 384-dot image, valid structure.
- End-to-end tests (`npm run test:e2e`, `tests/e2e/receipts.spec.ts` and `sales.spec.ts`), on a disposable test database:
  - the 58 mm receipt is 58 mm wide with exactly 48 mm of content and nothing outside it;
  - printing gives **one** 58 mm page, not A4 and no blank pages;
  - Sinhala names come first, with English as the fallback;
  - the totals, paid, outstanding, payment status and shop margin are shown;
  - the receipt page's HTML has no internal figures;
  - on an Android browser:
    - the RawBT link carries the exact ESC/POS raster (reset, 384-dot raster, feed);
    - "RawBT didn't open" is shown when nothing handles the link;
    - a second copy needs confirmation;
    - success is only claimed as "Sent to RawBT";
    - the not-installed page works;
    - the receipt PDF downloads at 58 mm;
  - the direct Bluetooth path still works against a simulated HM-A200U.

**Needs the real printer** (not yet done):

1. Print with RawBT from Chrome on the phone (production site) prints the receipt on 58 mm paper, with nothing cut off on either side.
2. The same from the Android app.
3. Sinhala product names print correctly: vowel signs and conjuncts as on screen.
4. A long invoice (20 or more items) prints completely, with no blank paper after it.
5. Turn the printer off, tap Print with RawBT, and check that RawBT shows its connection error. Turn it on and tap again: it prints, and the page asked before the second copy.
6. Out of paper or lid open: RawBT or the printer shows the problem, and after reloading paper the next print works.
7. The Print button → RawBT print service at 58 mm gives a readable receipt (not an A4 page shrunk down).
8. The A4 invoice still prints on an office printer / Save as PDF in A4.
