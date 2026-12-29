import { ONBOARDING_SELLER_STATUSES, requireSellerAnyPermission } from "@/lib/auth";
import { SellerLayout } from "@/components/layout/seller-layout";
import {
  SELLER_DOCUMENT_TYPES,
  SELLER_DOCUMENT_TYPE_LABELS,
  SUPERSEDED_REJECTION_REASON,
  db,
  documentTypeExpires,
  documentExpiryRequired,
  documentMissingRequiredExpiry,
  type DocumentStatus,
  type DocumentType,
} from "@avenick/database";
import { UPLOAD_POLICIES, browserDirectUploadsEnabled } from "@avenick/utils/browser-upload-policy";
import { cn } from "@avenick/utils";
import {
  Button,
  CellGrid,
  Dateline,
  EmptyState,
  Eyebrow,
  FieldWell,
  PageHeader,
  Stat,
  StatusPill,
  Surface,
  TierMark,
  type PillTone,
} from "@avenick/ui";
import {
  AlertTriangle,
  Upload,
  CheckCircle,
  Clock,
  XCircle,
  FileText,
  Calendar,
  RefreshCw,
  Eye,
  Info,
} from "lucide-react";
import { getTranslations } from "next-intl/server";
import {
  DocumentUploader,
  UploadDocumentButton,
  UploadDocumentPanel,
  type DocumentTypeOption,
} from "./upload-document";
import { documentIsInDate } from "../onboarding/document-selection";

export async function generateMetadata() {
  const t = await getTranslations("sellerRelations");
  return { title: t("documents.metaTitle") };
}

// Every row and every count here belongs to the acting seller; nothing may be
// prerendered or shared between sellers.
export const dynamic = "force-dynamic";

/**
 * What a row means to the seller right now. APPROVED past its expiry date is
 * EXPIRED (nothing sweeps expiry into the column, so it is derived on read,
 * the same way /onboarding and /compliance do it). A REJECTED row carrying
 * the supersession reason was replaced by the seller's own newer upload, not
 * refused by an admin, and is labelled as such.
 */
type EffectiveStatus = DocumentStatus | "SUPERSEDED" | "EXPIRY_MISSING";

// Enum → tone and icon. Four states, not five hues: a replaced row is neutral
// because nothing is owed on it. The KEYS are the effective status and are
// never translated; each label is sellerRelations.documents.status.<KEY>.
const STATUS_CONFIG: Record<EffectiveStatus, { tone: PillTone; icon: typeof CheckCircle }> = {
  APPROVED: { tone: "success", icon: CheckCircle },
  PENDING_REVIEW: { tone: "warning", icon: Clock },
  REJECTED: { tone: "danger", icon: XCircle },
  EXPIRED: { tone: "danger", icon: XCircle },
  SUPERSEDED: { tone: "neutral", icon: RefreshCw },
  EXPIRY_MISSING: { tone: "warning", icon: Clock },
};

/** How far ahead of a lapse the seller is warned; the copy quotes this same value. */
const EXPIRY_WARNING_DAYS = 30;

function daysUntilExpiry(d: Date): number {
  return Math.ceil((d.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
}
function isExpiringSoon(d: Date): boolean {
  const days = daysUntilExpiry(d);
  return days <= EXPIRY_WARNING_DAYS && days > 0;
}
// Same boundary as onboarding's documentIsInDate (expiry at the current
// instant counts as expired) so the two pages never disagree about a row.
function isExpired(d: Date): boolean {
  return !documentIsInDate({ expiryDate: d }, new Date());
}
const fmtDate = (d: Date) =>
  d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function effectiveStatus(doc: {
  type: string;
  status: DocumentStatus;
  expiryDate: Date | null;
  rejectionReason: string | null;
}): EffectiveStatus {
  if (doc.status === "REJECTED" && doc.rejectionReason === SUPERSEDED_REJECTION_REASON)
    return "SUPERSEDED";
  if (doc.status === "APPROVED" && documentMissingRequiredExpiry(doc)) return "EXPIRY_MISSING";
  if (doc.status === "APPROVED" && doc.expiryDate && isExpired(doc.expiryDate)) return "EXPIRED";
  return doc.status;
}

const DOCUMENT_POLICY = UPLOAD_POLICIES["seller-document"];

/**
 * The picker's options, built per render because the NAME of a document type is
 * read by a person and therefore belongs in the message tree, not in the
 * database package. The enum value stays the option's value; only the label is
 * translated, and SELLER_DOCUMENT_TYPE_LABELS remains the fallback for a type
 * the Prisma enum grows before this namespace does.
 */
function typeOptions(t: (key: string) => string): readonly DocumentTypeOption[] {
  return SELLER_DOCUMENT_TYPES.map((type) => ({
    value: type,
    label: documentTypeLabel(type, t),
    expires: documentTypeExpires(type),
    expiryRequired: documentExpiryRequired(type),
  }));
}

function documentTypeLabel(type: DocumentType, t: (key: string) => string): string {
  return (SELLER_DOCUMENT_TYPES as readonly string[]).includes(type)
    ? t(`documentType.${type}`)
    : SELLER_DOCUMENT_TYPE_LABELS[type];
}

function isDocumentType(value: string | undefined): value is DocumentType {
  return typeof value === "string" && (SELLER_DOCUMENT_TYPES as readonly string[]).includes(value);
}

export default async function DocumentsPage(props: {
  searchParams?: Promise<{ upload?: string }>;
}) {
  const searchParams = await props.searchParams;
  // PENDING_REVIEW is admitted on purpose: this is the page a seller under
  // review needs in order to file the evidence the review is waiting on.
  const { seller, membership } = await requireSellerAnyPermission(
    ["documents.view", "documents.manage"],
    {
      allowedSellerStatuses: ONBOARDING_SELLER_STATUSES,
    },
  );
  const t = await getTranslations("sellerRelations");
  const permissions = membership.permissions ?? [];
  const canManage = permissions.includes("*") || permissions.includes("documents.manage");
  const uploadsEnabled = browserDirectUploadsEnabled();

  const raw = await db.sellerDocument.findMany({
    where: { sellerId: seller.id },
    orderBy: { uploadedAt: "desc" },
    // reviewedAt is selected for ONE reason: it is the citation the verification
    // seal below is welded to. The seal throws in development without a `basis`
    // string, and the basis has to name the document that was reviewed AND when
    // — "Trade licence reviewed 14 Feb 2026" — because a brass mark reading
    // "Verified" with no reviewed row behind it is a fabricated trust signal
    // rendered in CSS. Same where clause, same scope, same reader: one more
    // scalar off a row this page already reads.
    select: {
      id: true,
      type: true,
      status: true,
      fileName: true,
      expiryDate: true,
      rejectionReason: true,
      uploadedAt: true,
      reviewedAt: true,
    },
  });
  const documents = raw.map((d) => ({
    id: d.id,
    name: d.fileName || documentTypeLabel(d.type, t),
    type: d.type,
    typeLabel: documentTypeLabel(d.type, t),
    status: effectiveStatus(d),
    expiryDate: d.expiryDate,
    rejectionReason: d.rejectionReason,
    uploadedAt: d.uploadedAt,
    reviewedAt: d.reviewedAt,
  }));

  // Expiry only matters on a document that is (or was) valid: a rejected or
  // replaced row lapsing is not something the seller needs to act on.
  const live = documents.filter(
    (d) => d.status === "APPROVED" || d.status === "EXPIRED" || d.status === "PENDING_REVIEW",
  );
  const expiringDocs = live.filter((d) => d.expiryDate && isExpiringSoon(d.expiryDate));
  const expiredDocs = live.filter(
    (d) => d.status === "EXPIRED" || (d.expiryDate && isExpired(d.expiryDate)),
  );
  // An approval that is still in date is valid, including one lapsing soon:
  // "expiring" is a warning about a valid document, not a different bucket.
  const validDocs = documents.filter((d) => d.status === "APPROVED");
  const underReview = documents.filter((d) => d.status === "PENDING_REVIEW");

  /**
   * THE SEAL'S BASIS, and the seal does not exist without it.
   *
   * The single most recently reviewed document that is APPROVED right now AND
   * carries a real reviewedAt. Every one of those three conditions is load
   * bearing: an approval with a null reviewedAt cannot be dated, so it cites
   * nothing and gets no mark; an EXPIRED row was approved once and is not
   * approved now; and taking the most recent keeps this to ONE seal, which is
   * the per-viewport budget. If nothing qualifies, `sealBasis` is null and the
   * mark is not rendered at all — the surface says what is true instead.
   */
  const sealSource =
    validDocs
      .filter((d): d is typeof d & { reviewedAt: Date } => d.reviewedAt !== null)
      .sort((a, b) => b.reviewedAt.getTime() - a.reviewedAt.getTime())[0] ?? null;
  const sealBasis = sealSource
    ? t("documents.sealBasis", { type: sealSource.typeLabel, date: fmtDate(sealSource.reviewedAt) })
    : null;

  // Deep link: /documents?upload=TRADE_LICENSE opens the form preset to that
  // type; any other value opens it unpreset. The value is only ever matched
  // against the enum, never echoed.
  const uploadParam = searchParams?.upload;
  const initialOpen = uploadParam !== undefined;
  const initialType = isDocumentType(uploadParam) ? uploadParam : null;

  return (
    <SellerLayout
      sellerName={seller.businessNameEn}
      tier={seller.tier}
      permissions={membership.permissions}
    >
      <DocumentUploader
        enabled={uploadsEnabled}
        canManage={canManage}
        types={typeOptions(t)}
        maxBytes={DOCUMENT_POLICY.maxBytes}
        accept={Object.keys(DOCUMENT_POLICY.mediaTypesByExtension).sort().join(",")}
        initialOpen={initialOpen}
        initialType={initialType}
      >
        <div className="seller-document-center space-y-block">
          <PageHeader
            className="seller-section-header"
            title={t("documents.title")}
            description={t("documents.description")}
            density="compact"
            // Expiry is derived on read rather than swept into a column, so the
            // page says which clock it is reading.
            dateline={t("documents.headerDateline", { days: String(EXPIRY_WARNING_DAYS) })}
            actions={
              <UploadDocumentButton variant="primary" size="sm">
                <Upload className="h-4 w-4" aria-hidden="true" /> {t("documents.uploadDocument")}
              </UploadDocumentButton>
            }
          />

          {seller.status === "PENDING_REVIEW" && (
            <FieldWell className="flex items-start gap-3 p-4">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" aria-hidden="true" />
              <div className="min-w-0">
                <p className="u-ui font-medium text-ink-1">
                  {t("documents.underReviewBanner.title")}
                </p>
                <p className="u-meta mt-0.5 text-ink-2">{t("documents.underReviewBanner.body")}</p>
              </div>
            </FieldWell>
          )}

          {!canManage && (
            <p className="u-ui flex items-start gap-2 text-ink-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" aria-hidden="true" />
              {/* The capability is named as an interpolation value so it survives
                  translation: a seller has to ask for it by the name it actually has. */}
              {t("documents.viewOnlyNotice", { permission: "documents-manage" })}
            </p>
          )}

          {/* Uploader — the form, or the honest disabled state when storage is not configured. */}
          <UploadDocumentPanel />

          <section
            aria-labelledby="document-readiness-heading"
            className="seller-document-readiness grid gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(36rem,1.35fr)]"
          >
            <Surface rung={3} rim className="seller-document-standing overflow-hidden">
              <div
                data-rule-ground=""
                className="flex h-full flex-col justify-between gap-5 p-5 [&>*]:relative"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="u-meta font-medium text-ink-3">
                        {t("documents.standing.eyebrow")}
                      </p>
                      <h2
                        id="document-readiness-heading"
                        className="u-h3 mt-1 max-w-desc text-ink-1"
                      >
                        {documents.length === 0
                          ? t("documents.standing.nothingFiled")
                          : underReview.length > 0 && validDocs.length === 0
                            ? t("documents.standing.nothingApprovedYet")
                            : validDocs.length > 0
                              ? t("documents.standing.approvedAndInDate", {
                                  count: validDocs.length,
                                  n: String(validDocs.length),
                                })
                              : t("documents.standing.noneInDate")}
                      </h2>
                    </div>
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-nested bg-neutral-soft text-ink-2 ring-1 ring-neutral-rule">
                      {validDocs.length > 0 ? (
                        <CheckCircle className="h-5 w-5 text-success-ink" aria-hidden="true" />
                      ) : underReview.length > 0 ? (
                        <Clock className="h-5 w-5 text-warning-ink" aria-hidden="true" />
                      ) : (
                        <FileText className="h-5 w-5" aria-hidden="true" />
                      )}
                    </span>
                  </div>
                  {sealBasis && (
                    <div className="mt-3">
                      <TierMark
                        verified
                        basis={sealBasis}
                        verifiedLabel={t("documents.standing.reviewed")}
                        showBasis
                      />
                    </div>
                  )}
                </div>
                <div>
                  <Dateline>
                    {sealBasis
                      ? t("documents.standing.markProvenance")
                      : t("documents.standing.noMarkExplanation")}
                  </Dateline>
                  <UploadDocumentButton variant="primary" size="sm" className="mt-3">
                    <Upload className="h-4 w-4" aria-hidden="true" />{" "}
                    {t("documents.uploadDocument")}
                  </UploadDocumentButton>
                </div>
              </div>
            </Surface>

            <CellGrid
              cols={{ base: 2, lg: 4 }}
              density="compact"
              className="seller-document-stats h-full"
            >
              <Stat
                label={t("documents.stats.valid")}
                value={validDocs.length}
                rank="section"
                icon={CheckCircle}
                chip={validDocs.length > 0 ? "success" : "neutral"}
              />
              <Stat
                label={t("documents.stats.expiringSoon")}
                value={expiringDocs.length}
                icon={AlertTriangle}
                chip={expiringDocs.length > 0 ? "warning" : "neutral"}
                note={t("documents.stats.withinDays", { days: String(EXPIRY_WARNING_DAYS) })}
              />
              <Stat
                label={t("documents.stats.expired")}
                value={expiredDocs.length}
                icon={XCircle}
                chip={expiredDocs.length > 0 ? "danger" : "neutral"}
              />
              <Stat
                label={t("documents.stats.underReview")}
                value={underReview.length}
                icon={Clock}
                chip="neutral"
              />
            </CellGrid>
          </section>

          {/* One "action required" well instead of two banners stacked above the
              list. Each row keeps its own sentence and its own deep link, so the
              uploader still opens preset to the type that needs filing. */}
          {(expiredDocs.length > 0 || expiringDocs.length > 0) && (
            <section aria-label={t("common.actionRequired")} className="space-y-2">
              <Eyebrow as="h2">{t("common.actionRequired")}</Eyebrow>
              <Surface rung={1} className="divide-y divide-hairline overflow-hidden">
                {expiredDocs.length > 0 && (
                  <div className="flex flex-wrap items-start gap-3 border-s-[3px] border-s-danger px-4 py-3">
                    <XCircle
                      className="mt-0.5 h-4 w-4 shrink-0 text-danger-ink"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="u-ui font-medium text-ink-1">
                        {t("documents.action.expiredHeadline", {
                          count: expiredDocs.length,
                          n: String(expiredDocs.length),
                        })}
                      </p>
                      <p className="u-meta mt-0.5 text-ink-2">
                        {t("documents.action.expiredBody", {
                          names: expiredDocs.map((d) => d.name).join(", "),
                        })}
                      </p>
                    </div>
                    <UploadDocumentButton
                      type={expiredDocs[0]!.type}
                      variant="secondary"
                      size="sm"
                      className="shrink-0"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />{" "}
                      {t("documents.action.renewNow")}
                    </UploadDocumentButton>
                  </div>
                )}
                {expiringDocs.length > 0 && (
                  <div className="flex flex-wrap items-start gap-3 border-s-[3px] border-s-warning px-4 py-3">
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-warning-ink"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="u-ui font-medium text-ink-1">
                        {t("documents.action.expiringHeadline", {
                          count: expiringDocs.length,
                          n: String(expiringDocs.length),
                          days: String(EXPIRY_WARNING_DAYS),
                        })}
                      </p>
                      <p className="u-meta mt-0.5 text-ink-2">
                        {t("documents.action.expiringBody", {
                          names: expiringDocs.map((d) => d.name).join(", "),
                        })}
                      </p>
                    </div>
                    <UploadDocumentButton
                      type={expiringDocs[0]!.type}
                      variant="secondary"
                      size="sm"
                      className="shrink-0"
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />{" "}
                      {t("documents.action.uploadRenewal")}
                    </UploadDocumentButton>
                  </div>
                )}
              </Surface>
            </section>
          )}

          {/* The filing itself */}
          {documents.length === 0 ? (
            <Surface rung={1} className="seller-document-empty">
              <EmptyState
                variant="compact"
                eyebrow={t("common.nothingRecorded")}
                headline={t("documents.empty.headline", { seller: seller.businessNameEn })}
                body={
                  canManage && uploadsEnabled
                    ? t("documents.empty.bodyCanUpload", { action: t("documents.uploadDocument") })
                    : t("documents.empty.bodyReadOnly")
                }
                icon={<FileText className="h-3.5 w-3.5" aria-hidden="true" />}
                action={
                  canManage && uploadsEnabled ? (
                    <UploadDocumentButton variant="primary" size="sm">
                      <Upload className="h-4 w-4" aria-hidden="true" />{" "}
                      {t("documents.uploadDocument")}
                    </UploadDocumentButton>
                  ) : undefined
                }
              />
            </Surface>
          ) : (
            <section aria-label={t("documents.filedSectionLabel")} className="space-y-2">
              <Eyebrow as="h2">{t("documents.onFile", { n: String(documents.length) })}</Eyebrow>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {documents.map((doc) => {
                  const cfg = STATUS_CONFIG[doc.status];
                  const StatusIcon = cfg.icon;
                  const expired = doc.status === "EXPIRED";
                  const expiring =
                    !expired && doc.status === "APPROVED" && doc.expiryDate
                      ? isExpiringSoon(doc.expiryDate)
                      : false;
                  const daysLeft =
                    doc.expiryDate && !isExpired(doc.expiryDate)
                      ? daysUntilExpiry(doc.expiryDate)
                      : null;
                  // Which follow-up makes sense depends on where the row is:
                  // renew a lapsed or lapsing approval, re-upload a refusal,
                  // replace an open review, and leave a valid or replaced row alone
                  // beyond the general upload button.
                  const followUp = expired
                    ? { label: t("documents.followUp.renew"), primary: true }
                    : expiring
                      ? { label: t("documents.followUp.renew"), primary: true }
                      : doc.status === "REJECTED"
                        ? { label: t("documents.followUp.reupload"), primary: true }
                        : doc.status === "EXPIRY_MISSING"
                          ? { label: t("documents.followUp.reupload"), primary: true }
                          : doc.status === "PENDING_REVIEW"
                            ? { label: t("documents.followUp.replace"), primary: false }
                            : null;

                  return (
                    <Surface
                      key={doc.id}
                      rung={2}
                      // The card wears the state: a lapsed or lapsing filing is a
                      // toned surface with a thicker inline-start edge, so the
                      // grid is readable in one pass without reading a badge.
                      tone={expired ? "danger" : expiring ? "warning" : "default"}
                      className={cn("flex flex-col p-4", (expired || expiring) && "border-s-[3px]")}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <Eyebrow className="min-w-0 truncate">{doc.typeLabel}</Eyebrow>
                        <StatusPill tone={cfg.tone} className="shrink-0 whitespace-nowrap">
                          <StatusIcon className="h-3 w-3" aria-hidden="true" />
                          {t(`documents.status.${doc.status}`)}
                        </StatusPill>
                      </div>

                      <p className="u-ui mt-1.5 truncate font-medium text-ink-1" title={doc.name}>
                        {doc.name}
                      </p>
                      <p className="u-meta text-ink-3">
                        {t("documents.uploadedOn", { date: fmtDate(doc.uploadedAt) })}
                      </p>

                      {doc.expiryDate && (
                        <p
                          className={cn(
                            "u-meta mt-2 flex items-center gap-1.5",
                            expired
                              ? "text-danger-ink"
                              : expiring
                                ? "text-warning-ink"
                                : "text-ink-2",
                          )}
                        >
                          <Calendar className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>
                            {isExpired(doc.expiryDate)
                              ? t("documents.expiredOn", { date: fmtDate(doc.expiryDate) })
                              : t("documents.expiresOn", { date: fmtDate(doc.expiryDate) })}
                            {daysLeft !== null && (
                              // ms-1, not ml-1: a physical margin is wrong in Arabic.
                              <span
                                className={cn(
                                  "ms-1 font-medium",
                                  expiring ? "text-warning-ink" : "text-ink-2",
                                )}
                              >
                                {daysLeft > 0
                                  ? t("documents.daysLeft", {
                                      count: daysLeft,
                                      n: String(daysLeft),
                                    })
                                  : t("documents.expiresToday")}
                              </span>
                            )}
                          </span>
                        </p>
                      )}

                      {/* The admin's reason, when there is one. A replaced row explains itself through its badge. */}
                      {doc.status === "REJECTED" && doc.rejectionReason && (
                        <Dateline className="mt-2 text-danger-ink">{doc.rejectionReason}</Dateline>
                      )}

                      <div className="mt-auto flex flex-wrap items-center gap-2 pt-3">
                        <Button variant="ghost" size="sm" asChild>
                          {/* The stored value is a private object key, not a URL;
                              the view route mints a short-lived signed link per
                              request. */}
                          <a
                            href={`/documents/${doc.id}/view`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" /> {t("documents.view")}
                            <span className="sr-only">
                              {" "}
                              {t("documents.viewSrHint", { name: doc.name })}
                            </span>
                          </a>
                        </Button>
                        {followUp && (
                          <UploadDocumentButton
                            type={doc.type}
                            variant={followUp.primary ? "secondary" : "ghost"}
                            size="sm"
                          >
                            {followUp.primary ? (
                              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            {followUp.label}
                          </UploadDocumentButton>
                        )}
                      </div>
                    </Surface>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </DocumentUploader>
    </SellerLayout>
  );
}
