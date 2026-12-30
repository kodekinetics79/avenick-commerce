import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { listSellerTaxProfiles } from "@avenick/database";
import { EmptyState, LedgerTable, PageHeader, StatusPill } from "@avenick/ui";
import { CheckField } from "@avenick/ui/invoicing";
import { formatCalendarDate } from "@avenick/utils";
import { zatcaIssueText, type ZatcaTranslator } from "@avenick/utils/zatca-text";
import { Pager } from "@/components/console/chrome";
import { AdminLayout } from "@/components/layout/admin-layout";
import { requireAdminSession } from "@/lib/auth";
import { normalizeSearchParams } from "@/lib/query-params";
import { ActionForm } from "../action-form";
import { verifyProfileAction } from "../actions";
import { ZatcaNav } from "../nav";

export async function generateMetadata() {
  const t = await getTranslations("adminZatca");
  return { title: t("sellers.metaTitle") };
}
export const dynamic = "force-dynamic";

const VAT_STATUS = { UNKNOWN: "profile.vatUnknown", REGISTERED: "profile.vatRegistered", NOT_REGISTERED: "profile.vatNotRegistered" } as const;
const RESIDENCY = { UNKNOWN: "profile.residencyUnknown", KSA: "profile.residencyKsa", NON_RESIDENT: "profile.residencyNonResident" } as const;

/** Sellers' tax profiles, and the check the platform makes before relying on one. */
export default async function SellerTaxProfilesPage(props: { searchParams: Promise<{ page?: string }> }) {
  await requireAdminSession();
  const searchParams = normalizeSearchParams(await props.searchParams);
  const page = Math.max(1, parseInt(searchParams.page ?? "1", 10) || 1);
  const limit = 25;
  const t = (await getTranslations("adminZatca")) as unknown as ZatcaTranslator;
  const locale = await getLocale();
  const { rows, total } = await listSellerTaxProfiles({ page, limit });

  return (
    <AdminLayout>
      <div className="space-y-block">
        <PageHeader
          linkComponent={Link}
          breadcrumbs={[{ label: t("nav.label"), href: "/vat/zatca" }, { label: t("sellers.title") }]}
          eyebrow={t("platform.eyebrow")}
          title={t("sellers.title")}
          description={t("sellers.description")}
        />
        <ZatcaNav current="sellers" />

        <LedgerTable
          rows={rows}
          getRowKey={(row) => row.profile.supplierKey}
          columns={[
            {
              key: "seller",
              label: t("sellers.seller"),
              render: ({ profile, seller }) => (
                <div>
                  <span className="text-ink-1">
                    {(locale === "ar" ? seller?.businessNameAr : null) ?? seller?.businessNameEn ?? t("documents.unknownSupplier")}
                  </span>
                  <span className="u-meta block text-ink-3" dir="ltr">{profile.legalNameEn}</span>
                  <span className="u-meta block text-ink-3" dir="rtl">{profile.legalNameAr}</span>
                </div>
              ),
            },
            {
              key: "vatStatus",
              label: t("sellers.vatStatus"),
              render: ({ profile }) => (
                <div>
                  <span className="text-ink-1">{t(VAT_STATUS[profile.vatStatus])}</span>
                  <span className="u-meta block text-ink-3">{t(RESIDENCY[profile.residency])}</span>
                </div>
              ),
            },
            {
              key: "vatNumber",
              label: t("sellers.vatNumber"),
              render: ({ profile }) => (
                <div className="u-mono text-meta text-ink-2" dir="ltr">
                  <span className="block">{profile.vatNumber || "—"}</span>
                  {profile.idNumber ? <span className="block text-ink-3">{`${profile.idScheme ?? ""} ${profile.idNumber}`}</span> : null}
                </div>
              ),
            },
            {
              key: "agreement",
              label: t("sellers.agreement"),
              hideOnMobile: true,
              render: ({ profile }) => t(profile.thirdPartyAcceptedAt ? "sellers.agreed" : "sellers.notAgreed"),
            },
            {
              key: "checked",
              label: t("sellers.checked"),
              render: ({ profile, issues }) =>
                profile.verifiedAt ? (
                  <StatusPill tone="success">{t("sellers.checkedOn", { date: formatCalendarDate(profile.verifiedAt, locale) })}</StatusPill>
                ) : (
                  <div className="space-y-2">
                    <StatusPill tone="warning">{t("sellers.notChecked")}</StatusPill>
                    {issues.length ? (
                      <div>
                        <p className="u-meta text-ink-2">{t("sellers.missing", { count: issues.length })}</p>
                        <ul className="u-meta list-disc ps-5 text-ink-3">
                          {issues.map((issue, index) => (
                            <li key={index}>{zatcaIssueText(t, issue)}</li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <ActionForm
                        action={verifyProfileAction}
                        hidden={{ supplierKey: profile.supplierKey, updatedAt: profile.updatedAt.toISOString() }}
                        submitLabel={t("sellers.verify")}
                        variant="secondary"
                      >
                        <CheckField required>{t("sellers.confirm")}</CheckField>
                      </ActionForm>
                    )}
                  </div>
                ),
            },
          ]}
          empty={<EmptyState eyebrow={t("platform.eyebrow")} headline={t("sellers.empty")} />}
          footer={
            <Pager
              page={page}
              totalPages={Math.max(1, Math.ceil(total / limit))}
              hrefFor={(target) => `/vat/zatca/sellers?page=${target}`}
              summary={t("sellers.footer", { count: total })}
            />
          }
        />
      </div>
    </AdminLayout>
  );
}
