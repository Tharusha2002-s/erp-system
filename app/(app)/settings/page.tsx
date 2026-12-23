import { Suspense } from "react";
import type { Metadata } from "next";
import { DetailSkeleton, PageIntro } from "@/components/page-parts";
import { BusinessProfileForm } from "@/components/settings/business-profile-form";
import { Card, CardContent } from "@/components/ui/card";
import { saveBusinessProfile } from "@/lib/settings/actions";
import { getBusinessProfile } from "@/lib/settings/queries";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <PageIntro description="Business profile for invoices and receipts. Numbering, units and other preferences come in a later stage." />
      <Suspense fallback={<DetailSkeleton />}>
        <Profile />
      </Suspense>
    </div>
  );
}

async function Profile() {
  const profile = await getBusinessProfile();
  return (
    <Card>
      <CardContent>
        <BusinessProfileForm profile={profile} action={saveBusinessProfile} />
      </CardContent>
    </Card>
  );
}
