"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, Textarea } from "@avenick/ui";
import { DecisionNoticeInline } from "@/app/approvals/decision-notice";
import { reviewCompanyDocumentAction } from "./actions";

/** Approve, or refuse with a reason the company will read. */
export function CompanyDocumentReview({ documentId, fileName }: { documentId: string; fileName: string }) {
  const t = useTranslations("adminCompanyDocuments");
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [refusal, setRefusal] = useState<string | null>(null);
  const reasonId = `reason-${documentId}`;

  async function decide(status: "APPROVED" | "REJECTED") {
    setPending(true);
    setRefusal(null);
    try {
      const result = await reviewCompanyDocumentAction({ documentId, status, reason });
      if (!result.ok) return setRefusal(result.error);
      router.refresh();
    } catch {
      setRefusal(t("errors.failed"));
    } finally {
      setPending(false);
    }
  }

  function onReject(event: FormEvent) {
    event.preventDefault();
    if (!reason.trim()) return setRefusal(t("errors.reasonRequired"));
    void decide("REJECTED");
  }

  return (
    <div className="flex w-full max-w-sm flex-col items-end gap-2">
      {rejecting ? (
        <form onSubmit={onReject} className="w-full space-y-2">
          <label htmlFor={reasonId} className="u-ui block font-medium text-ink-1">
            {t("reasonLabel", { name: fileName })}
          </label>
          <Textarea
            id={reasonId}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={500}
            required
            autoFocus
            disabled={pending}
          />
          <div className="flex justify-end gap-1.5">
            <Button type="button" variant="ghost" size="xs" disabled={pending} onClick={() => { setRejecting(false); setRefusal(null); }}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="danger" size="xs" loading={pending}>
              {t("confirmReject")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex justify-end gap-1.5">
          <Button type="button" variant="ghost" size="xs" disabled={pending} onClick={() => setRejecting(true)}>
            {t("reject")}
            <span className="sr-only"> {fileName}</span>
          </Button>
          <Button type="button" variant="secondary" size="xs" loading={pending} onClick={() => void decide("APPROVED")}>
            {t("approve")}
            <span className="sr-only"> {fileName}</span>
          </Button>
        </div>
      )}
      {refusal && <DecisionNoticeInline message={refusal} className="w-full" />}
    </div>
  );
}
