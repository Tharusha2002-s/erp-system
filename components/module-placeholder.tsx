import { Construction } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { verifySession } from "@/lib/auth/dal";
import { getNavItem } from "@/lib/navigation";

/**
 * Placeholder for a module that hasn't been built yet. It still performs the
 * server-side session check, so every protected route is guarded even before
 * its real content exists. The page <h1> lives in the header.
 */
export async function ModulePlaceholder({ href }: { href: string }) {
  await verifySession();
  const { label, description, planned, icon: Icon } = getNavItem(href);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <p className="text-sm text-muted-foreground">{description}</p>

      <Card>
        <CardHeader className="items-center text-center">
          <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Icon className="size-6" aria-hidden />
          </span>
          <CardTitle className="flex items-center justify-center gap-2 pt-2">
            <Construction className="size-4 text-muted-foreground" aria-hidden />
            {label} module coming in a later stage
          </CardTitle>
          <CardDescription>Nothing to show yet. When it&apos;s built, this module will include:</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="mx-auto grid max-w-2xl gap-2 text-sm sm:grid-cols-2">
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
