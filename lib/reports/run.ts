import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { getBusinessContext } from "@/lib/business-context";
import type { ReportTable } from "@/lib/finance/reports";
import * as A from "./build-accounts";
import * as P from "./build-profit";
import * as S from "./build-trade";
import type { ReportFilters } from "./filters";

export type ReportResult = { table: ReportTable } | { needs: "shop" | "supplier" };

/** Runs one report from the catalogue with validated filters. Owner session required. */
export async function runReport(f: ReportFilters): Promise<ReportResult> {
  await verifySession();
  const { timezone } = await getBusinessContext();
  const t = (table: ReportTable): ReportResult => ({ table });
  switch (f.def.kind) {
    case "sales-trend":
      return t(await S.salesTrend(f));
    case "sales-lines":
      return t(await S.salesLines(f));
    case "sales-by-shop":
      return t(await S.salesBy(f, "shop"));
    case "sales-by-product":
      return t(await S.salesBy(f, "product"));
    case "sales-by-category":
      return t(await S.salesBy(f, "category"));
    case "invoices":
      return t(await S.invoices(f));
    case "invoices-voided":
      return t(await S.invoices(f, true));
    case "purchases-trend":
      return t(await S.purchasesTrend(f));
    case "purchase-lines":
      return t(await S.purchaseLines(f));
    case "purchases-by-supplier":
      return t(await S.purchasesBySupplier(f));
    case "purchases-by-product":
      return t(await S.purchasesByProduct(f));
    case "purchase-status":
      return t(await S.purchaseStatus(f));
    case "purchases-outstanding":
      return t(await S.purchasesOutstanding(f));
    case "grn-lines":
      return t(await S.grnLines(f, timezone));
    case "grn-by-supplier":
      return t(await S.grnBy(f, timezone, "supplier"));
    case "grn-by-product":
      return t(await S.grnBy(f, timezone, "product"));
    case "grn-partial":
      return t(await S.grnPartial(f, timezone));
    case "grn-discrepancies":
      return t(await S.grnLines(f, timezone, "discrepancies"));
    case "grn-damaged":
      return t(await S.grnLines(f, timezone, "damaged"));
    case "stock-current":
      return t(await A.stock(f, "current"));
    case "stock-low":
      return t(await A.stock(f, "low"));
    case "stock-out":
      return t(await A.stock(f, "out"));
    case "stock-valuation":
      return t(await A.valuation(f));
    case "batch-stock":
      return t(await A.batchStock(f));
    case "movements":
      return t(await A.movements(f));
    case "shop-performance":
      return t(await A.shopPerformance(f));
    case "shop-statement": {
      const table = await A.shopStatement(f);
      return table ? t(table) : { needs: "shop" };
    }
    case "supplier-performance":
      return t(await A.supplierPerformance(f, timezone));
    case "supplier-statement": {
      const table = await A.supplierStatement(f);
      return table ? t(table) : { needs: "supplier" };
    }
    case "shop-payments":
      return t(await A.payments(f, "shop"));
    case "supplier-payments":
      return t(await A.payments(f, "supplier"));
    case "receivables":
      return t(await A.receivables(f));
    case "payables":
      return t(await A.payables(f));
    case "adjustments":
      return t(await A.adjustments(f));
    case "expenses":
      return t(await A.expenses(f));
    case "expenses-trend":
      return t(await A.expensesTrend(f));
    case "expenses-by-category":
      return t(await A.expensesByCategory(f));
    case "cashbook":
      return t(await A.cashbook(f));
    case "profit-loss":
      return t(await P.profitLoss(f));
    case "profit-trend":
      return t(await P.profitTrend(f));
    case "profit-by-product":
      return t(await P.profitBy(f, "product"));
    case "profit-by-shop":
      return t(await P.profitBy(f, "shop"));
    case "profit-by-batch":
      return t(await P.profitBy(f, "batch"));
    default:
      throw new Error(`Unknown report ${f.def.kind}`);
  }
}
