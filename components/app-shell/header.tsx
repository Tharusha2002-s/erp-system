import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth/dal";
import { GlobalSearch } from "./global-search";
import { MobileNav } from "./mobile-nav";
import { PageTitle } from "./page-title";
import { ThemeToggle } from "./theme-toggle";
import { UserMenu } from "./user-menu";

async function HeaderAccount() {
  const user = await getCurrentUser();
  return <UserMenu user={user} />;
}

function AccountSkeleton() {
  return (
    <div className="flex h-10 items-center gap-2 px-2" aria-hidden>
      <div className="size-8 animate-pulse rounded-full bg-muted" />
      <div className="hidden h-4 w-24 animate-pulse rounded bg-muted sm:block" />
    </div>
  );
}

export function Header() {
  return (
    <header className="sticky top-0 z-30 flex h-[calc(3.5rem+env(safe-area-inset-top,0px))] pt-[env(safe-area-inset-top,0px)] print:hidden items-center gap-2 border-b bg-background/95 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:px-4 lg:px-6">
      <MobileNav />
      <div className="min-w-0 flex-1">
        <PageTitle />
      </div>
      <GlobalSearch />
      <ThemeToggle />
      {/* Reads the session, so it streams in behind its own boundary. */}
      <Suspense fallback={<AccountSkeleton />}>
        <HeaderAccount />
      </Suspense>
    </header>
  );
}
