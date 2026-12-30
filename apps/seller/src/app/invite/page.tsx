import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { previewSellerStaffInvitation } from "@avenick/database";
import { BrandMark, Divider, Surface } from "@avenick/ui";
import { platformName, portalUrl } from "@avenick/utils/portal-config";
import { InviteForm } from "./invite-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("sellerTeam");
  // The address holds a single-use credential: keep it out of indexes and referrers.
  return { title: t("accept.metaTitle"), robots: { index: false }, referrer: "no-referrer" };
}

/** Public: listed in the seller portal's public paths. The token is the authority. */
export default async function InvitePage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  const invitation = typeof token === "string" ? await previewSellerStaffInvitation(token) : null;
  const t = await getTranslations("sellerTeam");
  const locale = await getLocale();
  const brand = platformName();
  const store = invitation ? (locale === "ar" && invitation.sellerNameAr) || invitation.sellerNameEn : "";

  return (
    <main className="mx-auto w-full max-w-md px-4 py-12">
      <div className="mb-6">
        <BrandMark name={brand} size={44} />
        <Divider drawn on className="mt-5 w-12" />
        <h1 className="u-h1 mt-4 text-ink-1">
          {invitation ? t("accept.title", { store }) : t("accept.unusableTitle")}
        </h1>
        <p className="u-body mt-1.5 text-ink-2">
          {invitation ? t("accept.intro", { email: invitation.email }) : t("accept.unusableBody")}
        </p>
      </div>
      {invitation && typeof token === "string" ? (
        <Surface rung={3} rim className="p-5 sm:p-6">
          <InviteForm token={token} email={invitation.email} termsUrl={portalUrl("customer", "/terms")} />
        </Surface>
      ) : (
        <Link href="/login" className="u-focus u-ui rounded-nested font-medium text-primary-ink hover:underline">
          {t("accept.signIn")}
        </Link>
      )}
    </main>
  );
}
