import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { SUPERSEDED_REJECTION_REASON, db, missingCompanyDocumentTypes } from "@avenick/database";
import { isRecordId } from "@avenick/utils";
import { Button, PageHeader, StatusPill, Surface, type PillTone } from "@avenick/ui";
import { AdminLayout } from "@/components/layout/admin-layout";
import { requireAdminSession } from "@/lib/auth";
import { CompanyStatusActions } from "../company-actions";
import { CompanyDocumentReview } from "./document-review";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  const t = await getTranslations("adminCompanyDocuments");
  return { title: t("title") };
}

const TONE: Record<string, PillTone> = {
  PENDING_REVIEW: "warning",
  APPROVED: "success",
  REJECTED: "danger",
  EXPIRED: "danger",
};

/** One buyer company's verification evidence, and the decision it gates. */
export default async function CompanyDetailPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  if (!isRecordId(id)) notFound();
  await requireAdminSession();

  const company = await db.company.findFirst({
    where: { id, deletedAt: null },
    select: {
      id: true,
      nameEn: true,
      crNumber: true,
      vatNumber: true,
      status: true,
      documents: {
        orderBy: { uploadedAt: "desc" },
        select: {
          id: true,
          type: true,
          fileName: true,
          status: true,
          expiresOn: true,
          rejectionReason: true,
          uploadedAt: true,
          reviewedAt: true,
          reviewer: { select: { firstName: true, lastName: true } },
        },
      },
    },
  });
  if (!company) notFound();

  const t = await getTranslations("adminCompanyDocuments");
  const statusT = await getTranslations("adminCompanies");
  const date = new Intl.DateTimeFormat(await getLocale(), { dateStyle: "medium", timeZone: "UTC" });
  const missing = missingCompanyDocumentTypes(company.vatNumber, company.documents);
  const now = new Date();

  return (
    <AdminLayout>
      <div className="space-y-block">
        <Button asChild variant="ghost" size="sm">
          <Link href="/companies">{t("back")}</Link>
        </Button>
        <PageHeader eyebrow={t("title")} title={company.nameEn} description={t("description")} />

        <Surface rung={1} className="flex flex-wrap items-start justify-between gap-4 p-5">
          <dl className="flex flex-wrap gap-x-8 gap-y-3">
            <div>
              <dt className="u-micro text-ink-3">{t("cr")}</dt>
              <dd className="u-mono u-ui text-ink-1">{company.crNumber ?? t("notRecorded")}</dd>
            </div>
            <div>
              <dt className="u-micro text-ink-3">{t("vat")}</dt>
              <dd className="u-mono u-ui text-ink-1">{company.vatNumber ?? t("notRecorded")}</dd>
            </div>
            <div>
              <dt className="u-micro text-ink-3">{t("companyStatus")}</dt>
              <dd className="u-ui text-ink-1">{statusT(`status.${company.status}`)}</dd>
            </div>
          </dl>
          <CompanyStatusActions companyId={company.id} name={company.nameEn} status={company.status} />
        </Surface>

        {missing.length > 0 && (
          <p className="u-ui text-warning-ink">
            {t("missing", { types: missing.map((type) => t(`type.${type}`)).join(", ") })}
          </p>
        )}

        <Surface rung={2} className="overflow-hidden">
          <h2 className="u-h3 px-5 pt-5 pb-3 text-ink-1">{t("documents")}</h2>
          {company.documents.length === 0 ? (
            <p className="u-meta px-5 pb-5 text-ink-3">{t("none")}</p>
          ) : (
            <ul className="border-t border-hairline">
              {company.documents.map((document) => {
                const replaced = document.rejectionReason === SUPERSEDED_REJECTION_REASON;
                const expired = document.status === "APPROVED" && document.expiresOn !== null && document.expiresOn <= now;
                const status = replaced ? "REPLACED" : expired ? "EXPIRED" : document.status;
                return (
                  <li key={document.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline px-5 py-4 last:border-b-0">
                    <div className="min-w-0">
                      <p className="u-ui font-medium text-ink-1">{t(`type.${document.type}`)}</p>
                      <p className="u-meta break-words text-ink-3">
                        {document.fileName} · {t("uploadedOn", { date: date.format(document.uploadedAt) })}
                        {document.expiresOn ? ` · ${t("expiresOn", { date: date.format(document.expiresOn) })}` : ""}
                      </p>
                      {document.reviewedAt && document.reviewer && (
                        <p className="u-meta text-ink-3">
                          {t("reviewedBy", {
                            name: `${document.reviewer.firstName} ${document.reviewer.lastName}`,
                            date: date.format(document.reviewedAt),
                          })}
                        </p>
                      )}
                      {document.rejectionReason && !replaced && (
                        <p className="u-meta mt-1 text-danger-ink">{t("reason", { reason: document.rejectionReason })}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-3">
                      <StatusPill tone={TONE[status] ?? "neutral"}>{t(`status.${status}`)}</StatusPill>
                      <Button asChild variant="link" size="sm">
                        <a
                          href={`/companies/${company.id}/documents/${document.id}/view`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={t("viewFile", { name: document.fileName })}
                        >
                          {t("view")}
                        </a>
                      </Button>
                      {document.status === "PENDING_REVIEW" && (
                        <CompanyDocumentReview documentId={document.id} fileName={document.fileName} />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Surface>
      </div>
    </AdminLayout>
  );
}
