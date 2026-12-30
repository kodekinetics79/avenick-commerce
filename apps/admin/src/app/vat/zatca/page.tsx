import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { PLATFORM_SUPPLIER_KEY, getOnboardingState, getTaxProfile, testIssuingAllowed } from "@avenick/database";
import { PageHeader, SectionHeader, Surface } from "@avenick/ui";
import { SigningUnitCard, TaxProfileForm, type ZatcaEnvironmentName } from "@avenick/ui/invoicing";
import { formatCalendarDate } from "@avenick/utils";
import { zatcaIssueText, type ZatcaTranslator } from "@avenick/utils/zatca-text";
import { AdminLayout } from "@/components/layout/admin-layout";
import { requireAdminSession } from "@/lib/auth";
import { ActionForm } from "./action-form";
import { connectUnitAction, disconnectUnitAction, resumeUnitAction, savePlatformProfileAction } from "./actions";
import { ZatcaNav } from "./nav";

const ENVIRONMENTS: ZatcaEnvironmentName[] = ["SANDBOX", "SIMULATION", "PRODUCTION"];

// The shared heading clips overflow on one line, which cuts descenders off a box
// trimmed to the capitals. These titles are short enough to wrap instead.
const wholeTitle = "[&_h2]:overflow-visible [&_h2]:whitespace-normal";

export async function generateMetadata() {
  const t = await getTranslations("adminZatca");
  return { title: t("platform.metaTitle") };
}
export const dynamic = "force-dynamic";

/** The platform as a supplier: its own tax profile and signing units. */
export default async function PlatformZatcaPage() {
  await requireAdminSession();
  const t = (await getTranslations("adminZatca")) as unknown as ZatcaTranslator;
  const locale = await getLocale();
  const [profile, states] = await Promise.all([
    getTaxProfile(PLATFORM_SUPPLIER_KEY),
    Promise.all(ENVIRONMENTS.map((environment) => getOnboardingState(PLATFORM_SUPPLIER_KEY, environment))),
  ]);
  const date = (value: Date | null | undefined) => (value ? formatCalendarDate(value, locale) : null);
  const missing = states[0]!.profileIssues;

  return (
    <AdminLayout>
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <PageHeader
          className="mb-0"
          linkComponent={Link}
          breadcrumbs={[{ label: t("platform.backToVat"), href: "/vat" }, { label: t("nav.label") }]}
          eyebrow={t("platform.eyebrow")}
          title={t("platform.title")}
          description={t("platform.description")}
        />
        <ZatcaNav current="platform" />

        <Surface tone="warning" className="space-y-1 p-4" role="note">
          <p className="u-ui font-medium text-ink-1">{t("platform.unproven")}</p>
          <p className="u-ui text-ink-2">{t(testIssuingAllowed() ? "platform.testSigningOn" : "platform.testSigningOff")}</p>
        </Surface>

        <Surface className="space-y-2 p-4">
          {missing.length ? (
            <>
              <h2 className="u-ui font-semibold text-ink-1">{t("platform.missingTitle")}</h2>
              <ul className="u-ui list-disc ps-5 text-ink-2">
                {missing.map((issue, index) => (
                  <li key={index}>{zatcaIssueText(t, issue)}</li>
                ))}
              </ul>
            </>
          ) : (
            <p className="u-ui text-ink-1">{t("platform.nothingMissing")}</p>
          )}
        </Surface>

        <section className="space-y-3">
          <SectionHeader className={wholeTitle} title={t("profile.title")} description={t("profile.description")} />
          <p className="u-ui text-ink-2">
            {profile?.verifiedAt ? t("profile.verified", { date: date(profile.verifiedAt)! }) : t("profile.notVerified")}
          </p>
          <Surface className="p-5">
            <TaxProfileForm
              profile={profile}
              agreementDate={null}
              ownSupplier
              t={t}
              Form={ActionForm}
              action={savePlatformProfileAction}
            />
          </Surface>
        </section>

        <section className="space-y-3">
          <SectionHeader className={wholeTitle} title={t("unit.title")} description={t("unit.description")} />
          {missing.length ? <p className="u-ui text-ink-1">{t("unit.completeFirst")}</p> : null}
          {ENVIRONMENTS.map((environment, index) => (
            <SigningUnitCard
              key={environment}
              environment={environment}
              state={states[index]!}
              isOwner
              canConnect={!missing.length && profile?.vatStatus !== "NOT_REGISTERED"}
              expires={date(states[index]!.unit?.certificateExpiresAt)}
              t={t}
              Form={ActionForm}
              actions={{ connect: connectUnitAction, resume: resumeUnitAction, disconnect: disconnectUnitAction }}
            />
          ))}
        </section>
      </div>
    </AdminLayout>
  );
}
