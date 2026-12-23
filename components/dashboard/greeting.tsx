import { getCurrentUser } from "@/lib/auth/dal";
import { getDashboardPeriod } from "@/lib/dashboard/queries";
import { formatCalendarDate } from "@/lib/format";
import { hourIn } from "@/lib/time";

export async function Greeting() {
  const [user, period] = await Promise.all([getCurrentUser(), getDashboardPeriod()]);
  const hour = hourIn(period.timezone);
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const firstName = user.name.split(/\s+/)[0];

  return (
    <div className="flex flex-col gap-1">
      <p className="text-lg font-semibold tracking-tight">
        {greeting}, {firstName}
      </p>
      <p className="text-sm text-muted-foreground">
        {formatCalendarDate(period.today)} · Amounts in {period.currency} · Dates in {period.timezone} time
      </p>
    </div>
  );
}
