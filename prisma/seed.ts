/**
 * Reference data required by the application. Idempotent: it only inserts
 * rows that are missing and never updates or deletes existing data, so owner
 * edits made in Settings are preserved.
 *
 *   npx prisma db seed
 */
import "../scripts/lib/env";

import { createPrismaClient } from "@/lib/db/create-client";
import { DocumentType, NumberResetPolicy } from "@/lib/generated/prisma/enums";

const prisma = createPrismaClient();

// SRS FR-PROD-15: configured units such as piece, packet, kilogram and litre.
const UNITS = [
  { name: "Piece", symbol: "pcs", allowsDecimal: false },
  { name: "Packet", symbol: "pkt", allowsDecimal: false },
  { name: "Kilogram", symbol: "kg", allowsDecimal: true },
  { name: "Litre", symbol: "L", allowsDecimal: true },
];

// Decision D7: <PREFIX>-<YEAR>-000001, reset yearly (configurable later).
const SERIES: { documentType: DocumentType; prefix: string }[] = [
  { documentType: DocumentType.PURCHASE, prefix: "PUR" },
  { documentType: DocumentType.GRN, prefix: "GRN" },
  { documentType: DocumentType.BATCH, prefix: "B" },
  { documentType: DocumentType.INVOICE, prefix: "INV" },
  { documentType: DocumentType.CUSTOMER_RECEIPT, prefix: "RCPT" },
  { documentType: DocumentType.SUPPLIER_PAYMENT, prefix: "SP" },
  { documentType: DocumentType.EXPENSE, prefix: "EXP" },
  { documentType: DocumentType.STOCK_ADJUSTMENT, prefix: "ADJ" },
  { documentType: DocumentType.SHOP_ADJUSTMENT, prefix: "SBA" },
  { documentType: DocumentType.SUPPLIER_OPENING_BALANCE, prefix: "SOB" },
  { documentType: DocumentType.BUSINESS_BALANCE_ENTRY, prefix: "BAL" },
  { documentType: DocumentType.SHOP_ORDER, prefix: "ORD" },
];

async function main() {
  const units = await prisma.unit.createMany({ data: UNITS, skipDuplicates: true });
  const series = await prisma.documentNumberSeries.createMany({
    data: SERIES.map((entry) => ({ ...entry, resetPolicy: NumberResetPolicy.YEARLY, padLength: 6 })),
    skipDuplicates: true,
  });
  console.log(`Seed complete: ${units.count} unit(s) and ${series.count} numbering series added (existing rows untouched).`);
}

main()
  .catch((error: unknown) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
