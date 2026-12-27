import { Suspense } from "react";
import { Header } from "@/components/app-shell/header";
import { NoticeToast } from "@/components/feedback/notice-toast";
import { Toaster } from "@/components/feedback/toaster";
import { Sidebar } from "@/components/app-shell/sidebar";

/**
 * Shell for every signed-in page. The layout itself is static (prerendered);
 * the session is verified inside each page and in the header's Suspense
 * boundary, because layouts don't re-run on client-side navigation.
 */
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="min-h-dvh bg-muted/30 pr-[env(safe-area-inset-right,0px)] pl-[env(safe-area-inset-left,0px)] print:bg-white print:p-0">
      <Sidebar />
      <div className="flex min-h-dvh flex-col transition-[padding] duration-200 ease-out motion-reduce:transition-none lg:pl-(--app-sidebar-width) print:pl-0">
        <Header />
        <main className="flex-1 px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 lg:px-8 print:p-0">
          {children}
        </main>
      </div>
      <Toaster />
      <Suspense fallback={null}>
        <NoticeToast />
      </Suspense>
    </div>
  );
}
