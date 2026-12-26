# Printing receipts on the HPRT HM-A200U with RawBT (Android)

The guide for the owner's printer: **HPRT MA200U-2A47 (HM-A200U)**: 58 mm paper, 48 mm (384 dots) print width, 203 dpi, ESC/POS, Bluetooth 4.0 / LE.

## How printing works

The page draws the receipt as a black-and-white picture at printer resolution: 384 dots wide for 58 mm. Sinhala is shaped by the browser with Noto Sans Sinhala, so it always prints exactly as on screen. The printer's own fonts are never used, because they have no Sinhala.

| Action | What happens |
|---|---|
| **Print with RawBT** (Android) | The picture is turned into ESC/POS raster data (`ESC @`, `GS v 0` in 64-row bands, then a 6-line feed so the footer clears the tear bar) and handed to RawBT. RawBT connects to the printer over Bluetooth and prints it. |
| **Nothing printed? Retry** | Sends again at once, with a freshly prepared job. |
| **Print another copy** | Asks for a second tap ("Tap again to print"), then sends a fresh job. It warns if the printer may still be busy with the last copy. |
| **Download receipt** | A PDF, one page, as wide as the roll, holding the same picture the printer gets. In the Android app it opens the share sheet: save it, or choose RawBT. |
| **Browser print** | Fallback through the system print screen. The page is exactly receipt-sized (58 mm × receipt length), never A4. |

The A4 invoice (office printer, A4 PDF) is separate: **Delivery → A4 invoice**, with **Print A4 / Save PDF**. The two pages link to each other.

The receipt and every printout are built only from the shop-facing invoice data on the server. Buying prices, supplier prices, batch costs, COGS, company profit and internal notes are never read for it, so they can't appear on it.

### How the receipt reaches RawBT

The only hand-off used is the one shown in RawBT's own demo app (github.com/402d/DemoRawBtPrinter):

- **Short receipts** (up to about 29 cm, which covers most invoices): the raw ESC/POS data goes inside the link `rawbt:base64,…`, aimed at the RawBT package `ru.a402d.rawbtprinter`.
  - In Chrome it is an `intent:` link with a fallback page for when RawBT isn't installed.
  - In the Android app it is the plain `rawbt:` link.
  - One tap opens RawBT.
- **Long receipts:** the picture is shared as a PNG file, and Android shows the share list, where you choose RawBT (ACTION_SEND image/png, also from RawBT's demo).
  - RawBT then prints it with its own image driver, using your settings (ESC general, 384 dots, `GS v 0`).
  - This is needed because Android can't pass a very long receipt inside a link: the data has to cross to RawBT in one message well under 1 MB.

RawBT doesn't report back to the web page. The page therefore says **"Sent to RawBT. Check your printer."** It never says "printed", and never reports a failure it can't see.

## One-time setup (manual steps on the phone)

Menu names can differ a little between RawBT versions. Look for the closest match.

1. **Install RawBT.** In Google Play, search for "RawBT" ("RawBT inkless print service", by 402d) and install it.
2. **Prepare the printer.** Charge it, load the 58 mm roll with the shiny (thermal) side facing the print head, close the lid and turn it on.
3. **Pair the printer with the phone.** Go to Android **Settings → Connected devices (or Bluetooth) → Pair new device** and choose **MA200U-2A47**. If it asks for a PIN, try **0000**, then **1234**.
4. **Connection in RawBT.** Go to RawBT **Settings → Connection**, choose **Bluetooth** (classic) and select **MA200U-2A47**.
   - Use **Bluetooth LE** only if classic Bluetooth doesn't connect.
   - Classic Bluetooth has flow control: the printer slows the phone down when its buffer is full. Bluetooth LE doesn't, so data can be lost on long receipts.
   - Allow the Bluetooth (and, on Android 11 or older, location) permission when RawBT asks.
5. **Printer in RawBT:**
   - driver **ESC general** (`esc_general`);
   - **203 dpi**;
   - paper **58 mm**;
   - print width **384 dots**;
   - image command **GS v 0** (default).
6. **Wait before disconnect.** In RawBT's connection settings, set **wait before disconnect** to **10 seconds** (the owner's printer cut off the bottom with a shorter wait; 10 s fixed it, 26 Dec 2026). This gives the printer time to receive the end of the receipt before RawBT closes the connection.
7. **Test RawBT on its own.** Use RawBT's own **test print**.
8. **In the ERP,** open any delivery → **Print receipt** and set **Paper** to **58 mm**. The phone remembers this. You can also set **Settings → Receipt paper width → 58 mm** so every device starts at 58 mm.

## Printing a receipt

1. Open the delivery and tap **Print receipt**. Wait until "Preparing receipt…" disappears; it takes about a second.
2. Check the preview on screen: shop, items, totals, paid, outstanding and payment status.
3. Tap **Print with RawBT**. The page shows "Opening RawBT…", and RawBT connects and prints. A long receipt opens the share list instead; choose **RawBT**.
4. The page then shows "Sent to RawBT at hh:mm. Check your printer."
5. Check the printed receipt:
   - Nothing printed: tap **Nothing printed? Retry**.
   - You want a second copy: wait until the printer stops, tap **Print another copy**, then **Tap again to print**.

A double tap sends only once. Each Retry and each copy prepares the receipt again from the current invoice. Nothing stays blocked: a hand-off always finishes after 2.5 seconds, even if RawBT never answers.

## If it doesn't print

| What you see | What to do |
|---|---|
| RawBT didn't come up after tapping Print with RawBT | Tap **Retry**. If it still doesn't come up, check RawBT is installed and enabled (link on the page). In Chrome, Android may ask "Open with RawBT?": choose RawBT and **Always**. |
| "Could not open RawBT: it isn't installed on this phone" | Chrome found no RawBT. Install it from Google Play and do the one-time setup. |
| RawBT says it can't connect | Turn Bluetooth on, keep the printer within 1–2 m, turn the printer off and on, then **Retry**. If it keeps failing, try the other connection type in RawBT (Bluetooth ↔ Bluetooth LE). |
| **The bottom of the receipt is missing** | In RawBT: use classic **Bluetooth** (not BLE) and raise **wait before disconnect** to **10 s**, then turn the printer off and on and **Retry**. If a long receipt still stops early, use **Download receipt** and print the PDF from RawBT. |
| **The next print starts with strange lines or part of the last receipt** | The last receipt was cut off: the printer kept the unfinished part and mixes it into the next print. Turn the printer **off and on** (clears it), set **wait before disconnect** to **10 s**, then print again. |
| The second copy didn't print | The printer was probably still busy. Wait until it stops, then **Print another copy** → **Tap again to print**. |
| RawBT can't connect and another printer app is open | Only one app can be connected to the printer at a time. Close the other app, or turn the printer off and on. |
| "Printing attempt failed. … Retry is available." | The receipt couldn't be prepared. Tap **Retry**. |
| Blank paper | The roll is in the wrong way round: the shiny side must face the print head. |
| Faded print | Battery low: charge the printer. |
| Printer light blinking, nothing prints | Out of paper or lid open: load paper, close the lid, **Retry**. |
| Right side cut off | The page's Paper is set to 80 mm. Choose **58 mm**. |

## What was fixed (December 2026)

| Problem | Cause in the code | Fix |
|---|---|---|
| "RawBT didn't open" although RawBT is installed | The page called it a failure when the browser wasn't left within 3 s. RawBT can take the job without fully covering the browser, or open slowly. | No failure is reported from timing any more. The page says "Sent to RawBT", with Retry. A "not installed" message appears only when Chrome actually reports RawBT missing (its fallback page). |
| Long receipts failed to open RawBT | The whole job went inside the link. Up to 700,000 characters (about 1.4 MB inside Android's hand-off message) were allowed, above what Android passes between apps. | Links are limited to 150,000 characters (about 300 KB). Longer receipts go as a picture file through the share list. |
| Second copy sometimes didn't print | The "Print another copy?" pop-up ran inside the tap; a dialog there can stop Android opening another app. The same job was reused, and there was no double-tap guard. | A state machine (`lib/printing/print-job.ts`): the second tap confirms instead of a pop-up, every send uses a freshly prepared job, double taps are ignored, and the page is never left blocked. |
| **Print with RawBT did nothing (app and Chrome), yet the page said "Sent to RawBT"** (26 Dec) | The tap handler marked the job as used, which cleared the link. React redraws the page right after the handler, before the browser follows the link, so the browser followed `#` instead of the RawBT link. The old tests blocked the link and never saw where a tap went. | The send is recorded just after the browser has followed the link. The e2e test now records the address a real tap opens (`intent:base64,…`, the same prepared job); it fails on the old code with `#`. The Android app loads the site, so it gets the fix without a new APK. |
| Bottom part missing | The picture and the ESC/POS data were checked and are complete: every row exactly once, in order, for 1-item to 30-item invoices and up to 6,000 rows. Most likely causes are outside the page: RawBT closing the Bluetooth connection before the printer received the end, or data lost over Bluetooth LE. A too-short final feed could also leave the footer under the tear bar. | The feed is now 6 lines. Long receipts no longer go inside the link. Setup now recommends classic Bluetooth and a wait before disconnect of 10 s. **On the owner's printer (26 Dec 2026) a 10 s wait fixed it**; with a shorter wait the bottom was cut off and the leftover came out on the next print. |

## Tests

**Automated** (run on every change; they don't need the printer):

- Unit tests (`npm run test:unit`):
  - `print-job.test.ts`:
    - the print-job states;
    - double taps are ignored;
    - Retry sends at once;
    - another copy needs a second tap;
    - a failure or a cancelled share never blocks;
    - a late result from an old attempt is ignored;
    - the ESC/POS job contains every row exactly once, in order, at 384 dots, for 1 to 6,000 rows, followed by the feed;
    - the routing by size.
  - `printing-export.test.ts`:
    - the receipt data has no cost, batch, COGS or supplier field;
    - the shop margin follows the Settings switch;
    - the RawBT link format;
    - the receipt PDF;
    - the font names.
- End-to-end tests (`npm run test:e2e`, `tests/e2e/receipts.spec.ts` and `sales.spec.ts`), on a disposable test database:
  - the 58 mm receipt is 58 mm wide with exactly 48 mm of content;
  - printing gives one 58 mm page, not A4;
  - on an Android browser:
    - the RawBT link carries the exact ESC/POS raster;
    - the receipt is still prepared when every font load fails;
    - a real tap opens exactly the prepared RawBT link (also Retry and another copy), not `#`;
    - a double tap sends once;
    - the result is "Sent to RawBT", never "printed" or a timing-based failure;
    - each send gets a fresh job;
    - Retry needs no question;
    - another copy needs a second tap;
    - no pop-up dialogs at all;
    - the not-installed fallback works.
  - **1-, 20- and 30-item invoices with long Sinhala names and English fallbacks:**
    - every item, the total, outstanding, payment status, shop margin and footer are on the receipt;
    - the printer image is 384 dots wide with ink right down to the footer;
    - it grows with the number of items;
    - the RawBT job carries exactly that image (inside the link for short receipts, as a picture for long ones);
    - no internal figures appear in the page.
  - The A4 invoice tests are unchanged.

**Needs the real printer** (not yet done):

1. Print with RawBT from Chrome on the phone prints the whole receipt on 58 mm paper, with nothing cut off on either side or at the bottom.
2. The same from the Android app.
3. Sinhala product names print correctly: vowel signs and conjuncts as on screen.
4. A 20-item and a 30-item invoice print completely. The 30-item one goes through the share list → RawBT.
5. **Nothing printed? Retry** prints. **Print another copy** → **Tap again to print** prints a second copy.
6. Turn the printer off, tap Print with RawBT, and check that RawBT shows its connection error. Turn it on, tap Retry, and it prints.
7. Out of paper or lid open: RawBT or the printer shows the problem, and after reloading paper Retry prints.
8. Download receipt saves a 58 mm PDF, and opening it in RawBT prints it.
9. Browser print gives a receipt-sized page.
10. The A4 invoice still prints in A4.
