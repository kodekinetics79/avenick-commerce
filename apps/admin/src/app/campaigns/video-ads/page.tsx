import Link from "next/link";
import { listAdCampaigns } from "@avenick/database";
import { Button, EmptyState, Field, LedgerTable, PageHeader, SectionHeader, StatusPill, Surface, type PillTone } from "@avenick/ui";
import { AdminLayout } from "@/components/layout/admin-layout";
import { CONTROL } from "@/components/console/chrome";
import { requireAdminSession } from "@/lib/auth";
import { createVideoAd, setVideoAdActive } from "./actions";

export const metadata = { title: "Video ads" };
export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  advertiserName: "Enter the advertiser name (up to 120 characters).",
  videoUrl: "The video address must start with https:// and end in .mp4 or .webm.",
  clickUrl: "The link must be an https:// address or a storefront path such as /brands.",
  headlineEn: "Enter the English headline (up to 120 characters).",
  headlineAr: "Enter the Arabic headline (up to 120 characters).",
  startsOn: "Choose the first day of the booking.",
  endsOn: "Choose a last day on or after the first day.",
};

const riyadh = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Asia/Riyadh" });

function status(ad: { isActive: boolean; startsAt: Date; endsAt: Date }, now: Date): [string, PillTone] {
  if (ad.endsAt < now) return ["Ended", "neutral"];
  if (!ad.isActive) return ["Paused", "warning"];
  return ad.startsAt > now ? ["Scheduled", "neutral"] : ["Running", "success"];
}

export default async function VideoAdsPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  await requireAdminSession();
  const [{ error, saved }, ads] = await Promise.all([searchParams, listAdCampaigns()]);
  const now = new Date();

  const input = (name: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <Field label={label} htmlFor={`ad-${name}`} required={props.required} hint={hint}>
      <input id={`ad-${name}`} name={name} className={CONTROL} data-rung={1} maxLength={props.type === "url" ? undefined : 120} {...props} />
    </Field>
  );

  return (
    <AdminLayout>
      <div className="space-y-section">
        <PageHeader
          eyebrow="Advertising"
          title="Video ads"
          description="The floating video on the storefront home, category, brand, product and search pages."
          dateline="While several ads are running, each visitor sees one of them, picked at random. Dates are Riyadh days."
          actions={<Link href="/campaigns" className="u-focus u-ui text-primary-ink hover:underline">Back to campaigns</Link>}
        />

        {error && <p role="alert" className="u-ui text-destructive">{ERRORS[error] ?? "The ad could not be saved."}</p>}
        {saved && <p role="status" className="u-ui text-ink-1">Ad booked. The storefront picks it up within a minute of its start.</p>}

        <Surface rung={2} className="p-4">
          <form action={createVideoAd} className="space-y-3">
            <SectionHeader title="Book an ad" description="Host the video file yourself or on the advertiser's site. Landscape (16:9), short and under 10 MB plays best." />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {input("advertiserName", "Advertiser", { required: true }, "Shown on the ad as “Ad · name”.")}
              {input("videoUrl", "Video address", { required: true, type: "url", placeholder: "https://…/spot.mp4" })}
              {input("headlineEn", "Headline (English)", { required: true })}
              {input("headlineAr", "Headline (Arabic)", { required: true, dir: "rtl", lang: "ar" })}
              {input("startsOn", "First day", { required: true, type: "date" })}
              {input("endsOn", "Last day", { required: true, type: "date" })}
              {input("clickUrl", "Link when clicked", {}, "Optional. An https:// address or a storefront path such as /brands.")}
            </div>
            <Button type="submit" size="sm">Book ad</Button>
          </form>
        </Surface>

        <LedgerTable
          title="Bookings"
          dateline="The 100 most recent. A view is counted once per visit; a click each time the link is followed."
          rows={ads}
          getRowKey={(ad) => ad.id}
          empty={<EmptyState eyebrow="No bookings" headline="No video ad has been booked." body="The storefront shows no floating video until one is running." />}
          columns={[
            {
              key: "advertiser",
              label: "Advertiser",
              render: (ad) => (
                <>
                  <span className="block font-medium text-ink-1">{ad.advertiserName}</span>
                  <a href={ad.videoUrl} target="_blank" rel="noopener noreferrer" className="u-focus u-meta text-primary-ink hover:underline">{ad.headlineEn}</a>
                </>
              ),
            },
            { key: "dates", label: "Runs", render: (ad) => `${riyadh.format(ad.startsAt)} – ${riyadh.format(ad.endsAt)}` },
            { key: "views", label: "Views", numeric: true, render: (ad) => ad.viewCount },
            { key: "clicks", label: "Clicks", numeric: true, render: (ad) => ad.clickCount },
            {
              key: "status",
              label: "Status",
              render: (ad) => {
                const [label, tone] = status(ad, now);
                return <StatusPill tone={tone}>{label}</StatusPill>;
              },
            },
            {
              key: "action",
              label: "Action",
              render: (ad) =>
                ad.endsAt < now ? null : (
                  <form action={setVideoAdActive.bind(null, ad.id, !ad.isActive)}>
                    <Button type="submit" size="sm" variant="ghost">{ad.isActive ? "Pause" : "Resume"}</Button>
                  </form>
                ),
            },
          ]}
        />
      </div>
    </AdminLayout>
  );
}
