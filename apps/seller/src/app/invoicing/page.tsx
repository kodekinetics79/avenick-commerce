import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { getOnboardingState, getTaxProfile, testIssuingAllowed } from "@avenick/database";
import { PageHeader, SectionHeader, Surface } from "@avenick/ui";
import { SigningUnitCard, TaxProfileForm, type ZatcaEnvironmentName } from "@avenick/ui/invoicing";
import { zatcaIssueText, type ZatcaTranslator } from "@avenick/utils/zatca-text";
import { ActionForm } from "@/components/invoicing/action-form";
import { SellerLayout } from "@/components/layout/seller-layout";
import { requireSellerPermission } from "@/lib/auth";
import { formatCalendarDate } from "@/lib/localized-date";
import { connectUnitAction, disconnectUnitAction, resumeUnitAction, saveProfileAction } from "./actions";

const ENVIRONMENTS: ZatcaEnvironmentName[] = ["SANDBOX", "SIMULATION", "PRODUCTION"];

// The shared heading clips overflow on one line, which cuts descenders off a box
// trimmed to the capitals. These titles are short enough to wrap instead.
const wholeTitle = "[&_h2]:overflow-visible [&_h2]:whitespace-normal";

export async function generateMetadata() {
  const t = await getTranslations("sellerInvoicing");
  return { title: t("setup.metaTitle") };
}

export default async function InvoicingPage() {
  const { seller, membership, userId, userRole } = await requireSellerPermission("settings.manage");
  const t = (await getTranslations("sellerInvoicing")) as unknown as ZatcaTranslator;
  const locale = await getLocale();
  const [profile, states] = await Promise.all([
    getTaxProfile(seller.id),
    Promise.all(ENVIRONMENTS.map((environment) => getOnboardingState(seller.id, environment))),
  ]);
  const date = (value: Date | null | undefined) => (value ? formatCalendarDate(value, locale) : null);
  // The signing unit is the account owner's alone; its actions check that again.
  const isOwner = userRole === "SELLER_OWNER" && userId === seller.userId;
  const unregistered = profile?.vatStatus === "NOT_REGISTERED";
  // An unregistered seller is missing nothing by not having a unit.
  const missing = states[0]!.profileIssues.filter((issue) => !(unregistered && issue.field === "vatStatus"));
  const connected = states.some((state) => state.status === "ACTIVE" || state.status === "RENEWAL_DUE");

  return (
    <SellerLayout sellerName={seller.businessNameEn} tier={seller.tier} permissions={membership.permissions}>
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <PageHeader className="mb-0" eyebrow={t("setup.eyebrow")} title={t("setup.title")} description={t("setup.description")} />

        <Surface tone="warning" className="space-y-1 p-4" role="note">
          <p className="u-ui font-medium text-ink-1">{t("setup.unproven")}</p>
          <p className="u-ui text-ink-2">{t(testIssuingAllowed() ? "setup.testSigningOn" : "setup.testSigningOff")}</p>
        </Surface>

        <Surface className="space-y-2 p-4">
          {missing.length ? (
            <>
              <h2 className="u-ui font-semibold text-ink-1">{t("setup.missingTitle")}</h2>
              <ul className="u-ui list-disc ps-5 text-ink-2">
                {missing.map((issue, index) => (
                  <li key={index}>{zatcaIssueText(t, issue)}</li>
                ))}
              </ul>
              <p className="u-ui text-ink-1">{t("setup.nextProfile")}</p>
            </>
          ) : (
            <>
              <p className="u-ui text-ink-1">{t("setup.nothingMissing")}</p>
              <p className="u-ui text-ink-1">
                {unregistered ? t("profile.notRegisteredNote") : t(connected ? "setup.nextNone" : "setup.nextUnit")}
              </p>
            </>
          )}
          <Link href="/invoices" className="u-ui text-primary-ink underline-offset-4 hover:underline">
            {t("setup.invoicesLink")}
          </Link>
        </Surface>

        <section className="space-y-3">
          <SectionHeader className={wholeTitle} title={t("profile.title")} description={t("profile.description")} />
          <p className="u-ui text-ink-2">
            {profile?.verifiedAt ? t("profile.verified", { date: date(profile.verifiedAt)! }) : t("profile.notVerified")}
          </p>
          {unregistered ? <p className="u-ui text-ink-1">{t("profile.notRegisteredNote")}</p> : null}
          {profile?.residency === "NON_RESIDENT" ? <p className="u-ui text-ink-1">{t("profile.nonResidentNote")}</p> : null}
          <Surface className="p-5">
            <TaxProfileForm
              profile={profile}
              agreementDate={date(profile?.thirdPartyAcceptedAt)}
              t={t}
              Form={ActionForm}
              action={saveProfileAction}
            />
          </Surface>
        </section>

        <section className="space-y-3">
          <SectionHeader className={wholeTitle} title={t("unit.title")} description={t("unit.description")} />
          {unregistered ? <p className="u-ui text-ink-1">{t("unit.notRegistered")}</p> : null}
          {!unregistered && missing.length ? <p className="u-ui text-ink-1">{t("unit.completeFirst")}</p> : null}
          {isOwner ? null : <p className="u-ui text-ink-1">{t("unit.ownerOnly")}</p>}
          {ENVIRONMENTS.map((environment, index) => (
            <SigningUnitCard
              key={environment}
              environment={environment}
              state={states[index]!}
              isOwner={isOwner}
              canConnect={!unregistered && !missing.length}
              expires={date(states[index]!.unit?.certificateExpiresAt)}
              t={t}
              Form={ActionForm}
              actions={{ connect: connectUnitAction, resume: resumeUnitAction, disconnect: disconnectUnitAction }}
            />
          ))}
        </section>
      </div>
    </SellerLayout>
  );
}
