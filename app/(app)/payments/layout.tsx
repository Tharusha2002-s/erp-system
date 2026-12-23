import { Suspense } from "react";
import { FinanceNav, FinanceNavLinks } from "@/components/finance/finance-nav";

/** Finance section: shared tabs above every payments page. */
export default function PaymentsLayout({ children }: LayoutProps<"/payments">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <div className="print:hidden">
        <Suspense fallback={<FinanceNavLinks active={null} />}>
          <FinanceNav />
        </Suspense>
      </div>
      {children}
    </div>
  );
}
