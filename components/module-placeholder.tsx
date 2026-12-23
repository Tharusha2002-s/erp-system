import { Construction } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { verifySession } from "@/lib/auth/dal";
import { getNavItem } from "@/lib/navigation";

/**
 * Placeholder for a module that hasn't been built yet. It still performs the
 * server-side session check, so every protected route is guarded even before
 * its real content exists.
 */
export async function ModulePlaceholder({ href }: { href: string }) {
  const { user } = await verifySession();
  const { label, description, planned, icon: Icon } = getNavItem(href);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <Icon className="size-6 text-muted-foreground" aria-hidden />
          {label}
        </h1>
        <p className="text-sm text-muted-foreground">
          {href === "/dashboard" ? `Welcome back, ${user.name}. ` : ""}
          {description}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Construction className="size-4 text-muted-foreground" aria-hidden />
            Coming in a later stage
          </CardTitle>
          <CardDescription>This module hasn&apos;t been built yet. It will include:</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-2 text-sm sm:grid-cols-2">
            {planned.map((feature) => (
              <li key={feature} className="flex gap-2">
                <span className="mt-2 size-1.5 shrink-0 rounded-full bg-muted-foreground/60" aria-hidden />
                <span>{feature}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
