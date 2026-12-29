import {
  COMPANY_DOCUMENT_TYPES,
  SUPERSEDED_REJECTION_REASON,
  documentTypeExpires,
  listCompanyDocuments,
  missingCompanyDocumentTypes,
} from "@avenick/database";
import { StatusPill, Surface, type PillTone } from "@avenick/ui";
import { UPLOAD_POLICIES, browserDirectUploadsEnabled } from "@avenick/utils/browser-upload-policy";
import { getB2B } from "@/components/b2b/i18n";
import type { B2BKey } from "@/components/b2b/messages";
import { CompanyDocumentUploadForm } from "./upload-form";

const TONE: Record<string, PillTone> = {
  PENDING_REVIEW: "warning",
  APPROVED: "success",
  REJECTED: "danger",
  EXPIRED: "danger",
};

/** The company administrator's verification documents: what was filed, what was decided, and the uploader. */
export async function CompanyDocumentsPanel({
  companyId,
  userId,
  vatNumber,
}: {
  companyId: string;
  userId: string;
  vatNumber: string | null;
}) {
  const { t, f } = await getB2B();
  const documents = await listCompanyDocuments(companyId, userId);
  const missing = missingCompanyDocumentTypes(vatNumber, documents);
  const typeLabel = (type: string) => t(`companyDocs.type.${type}` as B2BKey);
  const policy = UPLOAD_POLICIES["company-document"];
  const now = new Date();

  return (
    <Surface rung={2} className="space-y-4 p-5 sm:p-6">
      <div>
        <h2 className="u-h3 text-ink-1">{t("companyDocs.title")}</h2>
        <p className="u-body mt-2 max-w-prose text-ink-2">{t("companyDocs.description")}</p>
        {missing.length > 0 && (
          <p className="u-ui mt-2 font-medium text-warning-ink">
            {t("companyDocs.missing", { types: missing.map(typeLabel).join(", ") })}
          </p>
        )}
      </div>

      {documents.length === 0 ? (
        <p className="u-meta text-ink-3">{t("companyDocs.none")}</p>
      ) : (
        <ul className="border-t border-hairline">
          {documents.map((document) => {
            const replaced = document.rejectionReason === SUPERSEDED_REJECTION_REASON;
            const expired = document.status === "APPROVED" && document.expiresOn !== null && document.expiresOn <= now;
            const status = expired ? "EXPIRED" : document.status;
            return (
              <li key={document.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline py-3">
                <div className="min-w-0">
                  <p className="u-ui font-medium text-ink-1">{typeLabel(document.type)}</p>
                  <p className="u-meta break-words text-ink-3">
                    {document.fileName} · {t("companyDocs.uploadedOn", { date: f.date(document.uploadedAt) })}
                    {document.expiresOn ? ` · ${t("companyDocs.expiresOn", { date: f.date(document.expiresOn) })}` : ""}
                  </p>
                  {document.rejectionReason && !replaced && (
                    <p className="u-meta mt-1 text-danger-ink">{t("companyDocs.reason", { reason: document.rejectionReason })}</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <StatusPill tone={replaced ? "neutral" : TONE[status]}>
                    {t(`companyDocs.status.${replaced ? "REPLACED" : status}` as B2BKey)}
                  </StatusPill>
                  <a
                    className="u-focus u-ui text-ink-1 underline"
                    href={`/b2b/company/documents/${document.id}/view`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t("companyDocs.viewFile", { name: document.fileName })}
                  >
                    {t("companyDocs.view")}
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {browserDirectUploadsEnabled() ? (
        <CompanyDocumentUploadForm
          types={COMPANY_DOCUMENT_TYPES.map((value) => ({ value, label: typeLabel(value), expires: documentTypeExpires(value) }))}
          initialType={missing[0] ?? COMPANY_DOCUMENT_TYPES[0]!}
          maxBytes={policy.maxBytes}
          accept={Object.keys(policy.mediaTypesByExtension).join(",")}
        />
      ) : (
        <p role="status" className="u-meta text-ink-2">
          {t("companyDocs.storageUnavailable")}
        </p>
      )}
    </Surface>
  );
}
