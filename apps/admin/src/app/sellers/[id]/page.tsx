"use client";

import { useState, useEffect, useId, type ReactNode } from "react";
import { useParams } from "next/navigation";
import { AdminLayout } from "@/components/layout/admin-layout";
import { CheckCircle2, XCircle, FileText, MailPlus } from "lucide-react";
import { format } from "date-fns";
import { useTranslations } from "next-intl";
import { isRecordId } from "@avenick/utils";
import Link from "next/link";
import {
  Button,
  CellGrid,
  Dateline,
  EmptyState,
  Eyebrow,
  Field,
  FieldWell,
  Num,
  PageHeader,
  SkeletonCellGrid,
  SkeletonList,
  StatusPill,
  Surface,
  Textarea,
  TierMark,
  type PillTone,
} from "@avenick/ui";
import { DecisionNotice } from "@/app/approvals/decision-notice";
import { SellerBankReveal } from "@/components/seller-bank-reveal";
import { LicenceExpiryFlag } from "./licence-expiry-flag";
import { documentRefusalMessage } from "./document-refusal";
import { VatNumberFact } from "./vat-number-fact";
import { ReopenApplication } from "./reopen-application";
import { documentTypeLabel, sellerTypeLabel, statusLabel, tierLabel } from "@/app/approvals/status-labels";
import { NameChangePanel } from "./name-change-panel";

/**
 * What a document decision came back with when it did not land. A 409 carries
 * the row's real status so the reviewer sees what the queue missed; a 404 or a
 * network failure carries only the message.
 */
type DocumentNotice = { docId: string; message: string; currentStatus?: string };

/** Enum → tone. Four semantic states, which is all an operator distinguishes. */
const STATUS_TONE: Record<string, PillTone> = {
  ACTIVE: "success",
  APPROVED: "success",
  PENDING_REVIEW: "warning",
  EXPIRED: "warning",
  SUSPENDED: "danger",
  REJECTED: "danger",
};

/** One recorded fact, as a cell of the identity band. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <Eyebrow>{label}</Eyebrow>
      <div className="mt-1">{children}</div>
    </div>
  );
}

export default function SellerDetailPage() {
  const t = useTranslations("adminReview");
  const { id } = useParams<{ id: string }>();
  const [seller, setSeller] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  // "No such record" and "we could not read the record" are different facts, and
  // the old handler rendered both as the first — telling a reviewer the account
  // may have been removed when in truth the request had failed.
  const [loadError, setLoadError] = useState(false);
  const [rejectDocId, setRejectDocId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectDocError, setRejectDocError] = useState<string | null>(null);
  const [rejectSellerOpen, setRejectSellerOpen] = useState(false);
  const [sellerRejectReason, setSellerRejectReason] = useState("");
  const [sellerRejectError, setSellerRejectError] = useState<string | null>(null);
  const [sellerDecisionError, setSellerDecisionError] = useState<string | null>(null);
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [docNotice, setDocNotice] = useState<DocumentNotice | null>(null);
  const [docBusy, setDocBusy] = useState<string | null>(null);
  // WHICH decision is in flight, not merely that one is. Approve and Confirm
  // rejection both read the same busy flag, so without this both controls spun a
  // spinner at once and neither said which one the reviewer had actually fired.
  const [docAction, setDocAction] = useState<"approve" | "reject" | null>(null);
  const [sellerAction, setSellerAction] = useState<"approve" | "reject" | null>(null);
  const sellerReasonId = useId();
  const docReasonId = useId();

  useEffect(() => {
    // A malformed id is never a seller; skip the request and fall through to
    // the not-found state rather than asking the API to say so.
    if (!isRecordId(id)) { setLoading(false); return; }
    fetch(`/api/admin/sellers/${id}`)
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        // The route answers 404 for a record that is not there and a real error
        // status for everything else, so the two are told apart here rather than
        // both falling through to the not-found state. This adds a response
        // check; it removes none.
        if (response.status === 404) { setSeller(null); setLoading(false); return; }
        if (!response.ok || !body?.success || !body.data) throw new Error("Record unreadable");
        setSeller(body.data as Record<string, unknown>);
        setLoading(false);
      })
      .catch(() => { setLoadError(true); setLoading(false); });
  }, [id]);

  // A document decision is only reloaded into view when the API says it was
  // recorded. A 409 means the page was stale (already decided or replaced by a
  // newer upload) and a 404 means the row is gone; both are shown beside the
  // row instead of reloading into a state that quietly disagrees with the click.
  async function decideDoc(docId: string, path: "approve" | "reject", init: RequestInit): Promise<boolean> {
    setDocBusy(docId);
    setDocAction(path);
    setDocNotice(null);
    try {
      const res = await fetch(`/api/admin/compliance/${docId}/${path}`, { method: "PUT", ...init });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setDocNotice({
          docId,
          // A 409 keeps the route's wording, which names the row's real state.
          message: documentRefusalMessage(body, t),
          currentStatus: typeof body?.currentStatus === "string" ? body.currentStatus : undefined,
        });
        return false;
      }
      return true;
    } catch {
      setDocNotice({ docId, message: t("notice.notRecorded") });
      return false;
    } finally {
      setDocBusy(null);
      setDocAction(null);
    }
  }

  async function approveDoc(docId: string) {
    if (await decideDoc(docId, "approve", {})) window.location.reload();
  }

  async function rejectDoc(docId: string) {
    const reason = rejectReason.trim();
    // The route requires a reason (min 1) and writes it to the audit log, so an
    // empty one can only ever come back as a 400. Saying so on the field is
    // faster and clearer than a round trip; the server check is unchanged.
    if (!reason) { setRejectDocError(t("sellerDetail.errors.reasonAudit")); return; }
    setRejectDocError(null);
    const recorded = await decideDoc(docId, "reject", {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    if (recorded) window.location.reload();
  }

  // Approval is a recorded decision like the rejection below: the API refuses a
  // seller who is no longer pending, and reloading on any response would show a
  // page that quietly disagrees with the click. Read the body, reload only when
  // it says the decision landed.
  async function approveSeller() {
    setSubmitting(true);
    setSellerAction("approve");
    setSellerRejectError(null);
    setSellerDecisionError(null);
    try {
      const res = await fetch(`/api/admin/sellers/${id}/approve`, { method: "PUT" });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setSellerDecisionError(typeof body?.error === "string" ? body.error : t("sellerDetail.errors.approvalNotRecorded"));
        setSubmitting(false);
        setSellerAction(null);
        return;
      }
      window.location.reload();
    } catch {
      setSellerDecisionError(t("sellerDetail.errors.approvalNotRecorded"));
      setSubmitting(false);
      setSellerAction(null);
    }
  }

  async function resendSetupInvitation() {
    setInviteBusy(true);
    setInviteNotice(null);
    try {
      const res = await fetch(`/api/admin/sellers/${id}/invite`, { method: "POST" });
      const body = await res.json().catch(() => null);
      setInviteNotice(res.ok && body?.success
        ? t("sellerDetail.invitationSent")
        : t("sellerDetail.invitationFailed"));
    } catch {
      setInviteNotice(t("sellerDetail.invitationFailed"));
    } finally {
      setInviteBusy(false);
    }
  }

  // Seller rejection is a recorded decision: the API requires a reason and
  // writes it to the audit log, so the button only fires once one is given.
  async function rejectSeller() {
    const reason = sellerRejectReason.trim();
    if (!reason) { setSellerRejectError(t("sellerDetail.errors.reasonRequired")); return; }
    setSubmitting(true);
    setSellerAction("reject");
    setSellerRejectError(null);
    try {
      const res = await fetch(`/api/admin/sellers/${id}/reject`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setSellerRejectError(typeof body?.error === "string" ? body.error : t("sellerDetail.errors.rejectionNotRecorded"));
        setSubmitting(false);
        setSellerAction(null);
        return;
      }
      window.location.reload();
    } catch {
      setSellerRejectError(t("sellerDetail.errors.rejectionNotRecorded"));
      setSubmitting(false);
      setSellerAction(null);
    }
  }

  if (loading) {
    return (
      <AdminLayout>
        <div className="space-y-block">
          <SkeletonCellGrid count={8} />
          <SkeletonList rows={4} />
        </div>
      </AdminLayout>
    );
  }

  if (loadError) {
    return (
      <AdminLayout>
        <Surface rung={1}>
          <EmptyState
            eyebrow={t("sellerDetail.loadError.eyebrow")}
            headline={t("sellerDetail.loadError.headline")}
            body={t("sellerDetail.loadError.body")}
            action={
              <Button variant="secondary" size="sm" asChild>
                <Link href="/sellers">{t("sellerDetail.back")}</Link>
              </Button>
            }
          />
        </Surface>
      </AdminLayout>
    );
  }

  if (!seller) {
    return (
      <AdminLayout>
        <Surface rung={1}>
          <EmptyState
            eyebrow={t("sellerDetail.notFound.eyebrow")}
            headline={t("sellerDetail.notFound.headline")}
            body={t("sellerDetail.notFound.body")}
            action={
              <Button variant="secondary" size="sm" asChild>
                <Link href="/sellers">{t("sellerDetail.back")}</Link>
              </Button>
            }
          />
        </Surface>
      </AdminLayout>
    );
  }

  const s = seller as Record<string, unknown>;
  const docs = (s.documents as Record<string, unknown>[]) ?? [];
  // Computed by the API from the seller's own recent activity; null when there
  // is too little data. The stored `accountHealth` column is never recomputed
  // and is deliberately not shown.
  const performance = (s.performance as { score: number; windowDays: number } | null | undefined) ?? null;
  const status = String(s.status);
  const tier = String(s.tier);
  const pendingDocs = docs.filter((doc) => String((doc as Record<string, unknown>).status) === "PENDING_REVIEW").length;

  /**
   * THE SEAL'S CITATION, and the reason the seal is allowed to exist at all.
   *
   * <TierMark verified> throws in development without a `basis`, because a brass
   * arc travelling around a badge that says "Verified" with no reviewed document
   * behind it is a fabricated trust signal rendered in CSS. So the basis is
   * computed here from the rows the API already returned: the most recently
   * REVIEWED document that was APPROVED, with a real reviewedAt on it. If no
   * such row exists there is no mark — not a greyed one, not a pending one.
   *
   * This is the console's copy of the same object the storefront shows a buyer,
   * fed from the same column an administrator on this screen wrote.
   */
  const verificationBasis = (() => {
    const reviewed = docs
      .filter((doc) => {
        const d = doc as Record<string, unknown>;
        return String(d.status) === "APPROVED" && Boolean(d.reviewedAt);
      })
      .map((doc) => doc as Record<string, unknown>)
      .sort((a, b) => new Date(String(b.reviewedAt)).getTime() - new Date(String(a.reviewedAt)).getTime())[0];
    if (!reviewed) return null;
    return t("sellerDetail.verificationBasis", {
      type: documentTypeLabel(t, String(reviewed.type)),
      date: format(new Date(String(reviewed.reviewedAt)), "d MMM yyyy"),
    });
  })();

  return (
    <AdminLayout>
      <div className="space-y-block">
        <PageHeader
          eyebrow={t("sellerDetail.eyebrow")}
          title={String(s.businessNameEn)}
          breadcrumbs={[
            { label: t("sellerDetail.breadcrumbSellers"), href: "/sellers" },
            { label: String(s.businessNameEn) },
          ]}
          linkComponent={Link}
          dateline={t("sellerDetail.dateline")}
          actions={
            <div className="flex items-center gap-2">
              <StatusPill tone={STATUS_TONE[status] ?? "neutral"} dot>{statusLabel(t, status)}</StatusPill>
              {(tier === "GOLD" || tier === "PLATINUM") && <TierMark tier={tier} />}
            </div>
          }
        />

        {Boolean(s.businessNameAr) && (
          <p className="u-lead -mt-2 text-ink-2" dir="rtl">{String(s.businessNameAr)}</p>
        )}

        {Boolean(s.nameChangeRequestedAt) && (
          <NameChangePanel
            sellerId={id}
            current={{ businessNameEn: String(s.businessNameEn), businessNameAr: (s.businessNameAr as string | null) ?? null }}
            requested={{
              businessNameEn: String(s.pendingBusinessNameEn),
              businessNameAr: (s.pendingBusinessNameAr as string | null) ?? null,
            }}
          />
        )}

        {/* One panel divided by hairlines. Eight independently bordered boxes is
            what made a commission rate and a commercial registration number read
            as equally important objects. */}
        <CellGrid cols={{ base: 2, lg: 4 }}>
          <Fact label={t("sellerDetail.facts.accountStatus")}>
            <StatusPill tone={STATUS_TONE[status] ?? "neutral"}>{statusLabel(t, status)}</StatusPill>
          </Fact>
          <Fact label={t("sellerDetail.facts.tier")}>
            {tier === "GOLD" || tier === "PLATINUM" ? (
              <TierMark tier={tier} />
            ) : tier === "VERIFIED" ? (
              <StatusPill tone="accent">{t("sellerDetail.verified")}</StatusPill>
            ) : (
              <p className="u-ui text-ink-1">{tierLabel(t, tier)}</p>
            )}
          </Fact>
          <Fact label={t("sellerDetail.facts.cr")}>
            {/* Mono is for identifiers. A commercial registration number is one. */}
            <p className="u-ui u-mono text-ink-1">{String(s.crNumber)}</p>
          </Fact>
          <VatNumberFact vatNumber={s.vatNumber} />
          <Fact label={t("sellerDetail.facts.commission")}>
            <Num value={Number(s.commissionRate)} unit="%" />
          </Fact>
          <Fact label={t("sellerDetail.facts.registeredIn")}>
            <p className="u-ui text-ink-1">
              {t("sellerDetail.facts.location", { country: String(s.country), city: String(s.city) })}
            </p>
          </Fact>
          <Fact label={t("sellerDetail.facts.businessType")}>
            <p className="u-ui text-ink-1">{sellerTypeLabel(t, String(s.type))}</p>
          </Fact>
          <Fact label={t("sellerDetail.facts.rating")}>
            {/* Averaged by the API over this seller's product reviews; the stored
                SellerProfile.rating column is never recomputed and is not read. */}
            {s.rating ? (
              <>
                <Num value={Number(s.rating).toFixed(1)} />
                <Dateline>
                  {t("sellerDetail.ratingBasis", { count: Number(s.reviewCount).toLocaleString("en-US") })}
                </Dateline>
              </>
            ) : (
              <p className="u-ui text-ink-2">{t("sellerDetail.noReviews")}</p>
            )}
          </Fact>
          {/* The single seal on this page. One animated seal per viewport is the
              budget, and this is where the evidence for it lives. */}
          <Fact label={t("sellerDetail.facts.verification")}>
            {verificationBasis ? (
              <TierMark verified basis={verificationBasis} showBasis verifiedLabel={t("sellerDetail.verifiedLabel")} />
            ) : (
              // Not a greyed-out mark and not "pending": no approved document
              // carries a review date, so there is nothing to verify against and
              // the honest thing is to say which fact is missing.
              <p className="u-ui text-ink-2">{t("sellerDetail.noVerification")}</p>
            )}
          </Fact>
          <Fact label={t("sellerDetail.facts.performance")}>
            {performance ? (
              <>
                <Num value={performance.score} unit="/ 100" />
                <Dateline>
                  {t("sellerDetail.performanceBasis", { days: performance.windowDays.toLocaleString("en-US") })}
                </Dateline>
              </>
            ) : (
              // Not a zero and not a score: the API says there is too little of
              // this seller's own activity to compute one, and it says so here.
              <p className="u-ui text-ink-2">{t("sellerDetail.notEnoughData")}</p>
            )}
          </Fact>
        </CellGrid>

        {/* Evidence first, decision after it. */}
        <Surface rung={1} className="overflow-hidden">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-4 pb-3">
            <div>
              <Eyebrow>{t("sellerDetail.evidenceEyebrow")}</Eyebrow>
              <h2 className="u-h3 text-ink-1">{t("sellerDetail.evidenceTitle")}</h2>
            </div>
            {pendingDocs > 0 && (
              <StatusPill tone="warning">
                {t("sellerDetail.awaitingDecision", { count: pendingDocs, total: pendingDocs.toLocaleString("en-US") })}
              </StatusPill>
            )}
          </div>

          <div className="border-t border-hairline">
            {/* An empty card is indistinguishable from a broken one; say that
                nothing was filed so the reviewer does not approve on silence. */}
            {docs.length === 0 && (
              <EmptyState
                eyebrow={t("sellerDetail.noDocs.eyebrow")}
                headline={t("sellerDetail.noDocs.headline")}
                body={t("sellerDetail.noDocs.body")}
              />
            )}
            {docs.map((doc) => {
              const d = doc as Record<string, unknown>;
              const docId = String(d.id);
              const docStatus = String(d.status);
              return (
                <div key={docId} className="space-y-2 border-b border-hairline px-4 py-3 last:border-b-0">
                  {docNotice?.docId === docId && (
                    <DecisionNotice message={docNotice.message} currentStatus={docNotice.currentStatus} />
                  )}

                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="u-ui font-medium text-ink-1">{documentTypeLabel(t, String(d.type))}</p>
                      {/* The stored file reference is a private object key, not a
                          link, and the API does not ship it; the view route mints a
                          short-lived signed URL per request. */}
                      <a
                        href={`/documents/${encodeURIComponent(docId)}/view`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="u-focus u-meta u-mono inline-flex items-center gap-1.5 rounded-nested text-primary-ink hover:underline"
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {String(d.fileName)}
                        <span className="sr-only">{t("sellerDetail.opensNewTab")}</span>
                      </a>
                      <LicenceExpiryFlag doc={d} />
                      {Boolean(d.rejectionReason) && (
                        <p className="u-meta mt-1 text-danger-ink">
                          {t("sellerDetail.rejectedReason", { reason: String(d.rejectionReason) })}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <StatusPill tone={STATUS_TONE[docStatus] ?? "neutral"}>{statusLabel(t, docStatus)}</StatusPill>
                      {docStatus === "PENDING_REVIEW" && (
                        <>
                          <Button
                            variant="secondary"
                            size="xs"
                            className="text-success-ink"
                            onClick={() => approveDoc(docId)}
                            loading={docBusy === docId && docAction === "approve"}
                            disabled={docBusy === docId}
                          >
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            {t("sellerDetail.approve")}
                            <span className="sr-only">
                              {t("sellerDetail.approveSr", { type: documentTypeLabel(t, String(d.type)) })}
                            </span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="hover:text-danger-ink"
                            disabled={docBusy === docId}
                            onClick={() => { setRejectDocId(docId); setRejectReason(""); setRejectDocError(null); }}
                          >
                            <XCircle className="h-3 w-3" aria-hidden="true" />
                            {t("sellerDetail.reject")}
                            <span className="sr-only">
                              {t("sellerDetail.rejectSr", { type: documentTypeLabel(t, String(d.type)) })}
                            </span>
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* The reason form belongs to the document being rejected. It
                      used to open at the bottom of the page, where nothing said
                      WHICH document the reason would be attached to. */}
                  {rejectDocId === docId && (
                    <FieldWell
                      as="form"
                      className="p-3"
                      onSubmit={(event) => { event.preventDefault(); void rejectDoc(docId); }}
                    >
                      <Field
                        label={t("sellerDetail.docRejectLabel", { type: documentTypeLabel(t, String(d.type)) })}
                        htmlFor={`${docReasonId}-${docId}`}
                        error={rejectDocError ?? undefined}
                        hint={t("sellerDetail.docRejectHint")}
                        required
                      >
                        <Textarea
                          id={`${docReasonId}-${docId}`}
                          autoFocus
                          rows={2}
                          aria-invalid={rejectDocError ? true : undefined}
                          value={rejectReason}
                          onChange={(event) => setRejectReason(event.target.value)}
                          disabled={docBusy === docId}
                          placeholder={t("sellerDetail.docRejectPlaceholder")}
                        />
                      </Field>
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={docBusy === docId}
                          onClick={() => { setRejectDocId(null); setRejectReason(""); setRejectDocError(null); setDocNotice(null); }}
                        >
                          {t("sellerDetail.cancel")}
                        </Button>
                        <Button
                          type="submit"
                          variant="danger"
                          size="sm"
                          loading={docBusy === docId && docAction === "reject"}
                          disabled={docBusy === docId}
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> {t("sellerDetail.confirmReject")}
                        </Button>
                      </div>
                    </FieldWell>
                  )}
                </div>
              );
            })}
          </div>
        </Surface>

        <SellerBankReveal sellerId={String(id)} />

        {/* The application decision sits BELOW the evidence, not above it. A
            reviewer reaches it having passed the filed documents, which is both
            the right reading order and the reason it is hard to hit by accident. */}
        {status === "REJECTED" && <ReopenApplication sellerId={id} />}

        {status === "PENDING_REVIEW" && (
          <Surface rung={1} className="space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <Eyebrow>{t("sellerDetail.decisionEyebrow")}</Eyebrow>
                <h2 className="u-h3 text-ink-1">{t("sellerDetail.decisionTitle")}</h2>
                {/* The second sentence is a disclosure, not a flourish: it is
                    the reviewer's only warning that approval would rest on no
                    filed evidence, so it survives into every language. */}
                <p className="u-ui max-w-desc text-ink-2">
                  {t("sellerDetail.decisionBody")}{" "}
                  {docs.length === 0 && t("sellerDetail.decisionNoDocuments")}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {Boolean(s.requiresPasswordSetup) && (
                  <Button variant="secondary" onClick={resendSetupInvitation} loading={inviteBusy} disabled={submitting || inviteBusy}>
                    <MailPlus className="h-4 w-4" aria-hidden="true" /> {t("sellerDetail.resendInvitation")}
                  </Button>
                )}
                <Button
                  variant="secondary"
                  onClick={approveSeller}
                  loading={sellerAction === "approve"}
                  disabled={submitting}
                  className="text-success-ink"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {t("sellerDetail.approveSeller")}
                </Button>
                <Button
                  variant="ghost"
                  disabled={submitting}
                  onClick={() => { setRejectSellerOpen(true); setSellerRejectError(null); }}
                  className="hover:text-danger-ink"
                >
                  <XCircle className="h-4 w-4" aria-hidden="true" /> {t("sellerDetail.reject")}
                </Button>
              </div>
            </div>

            {sellerDecisionError && <DecisionNotice message={sellerDecisionError} />}
            {inviteNotice && <DecisionNotice message={inviteNotice} />}

            {rejectSellerOpen && (
              <FieldWell
                as="form"
                className="p-3"
                onSubmit={(event) => { event.preventDefault(); void rejectSeller(); }}
              >
                <Field
                  label={t("sellerDetail.sellerRejectLabel")}
                  htmlFor={sellerReasonId}
                  error={sellerRejectError ?? undefined}
                  hint={t("sellerDetail.sellerRejectHint")}
                  required
                >
                  <Textarea
                    id={sellerReasonId}
                    autoFocus
                    rows={2}
                    aria-invalid={sellerRejectError ? true : undefined}
                    value={sellerRejectReason}
                    onChange={(event) => setSellerRejectReason(event.target.value)}
                    disabled={submitting}
                    placeholder={t("sellerDetail.sellerRejectPlaceholder")}
                  />
                </Field>
                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={submitting}
                    onClick={() => { setRejectSellerOpen(false); setSellerRejectReason(""); setSellerRejectError(null); }}
                  >
                    {t("sellerDetail.cancel")}
                  </Button>
                  <Button type="submit" variant="danger" size="sm" loading={sellerAction === "reject"} disabled={submitting}>
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> {t("sellerDetail.confirmReject")}
                  </Button>
                </div>
              </FieldWell>
            )}
          </Surface>
        )}
      </div>
    </AdminLayout>
  );
}
