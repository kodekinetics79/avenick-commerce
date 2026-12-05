"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Check, ExternalLink, X } from "lucide-react";
import { Button, EmptyState, Input, StatusPill, Surface } from "@avenick/ui";

export interface ProductComplianceQueueRow {
  id: string;
  productName: string;
  sellerName: string;
  type: string;
  fileName: string;
  createdAt: string;
  validUntil: string | null;
}

export function ProductComplianceQueue({ rows }: { rows: ProductComplianceQueueRow[] }) {
  const t = useTranslations("adminReview.productCompliance");
  const router = useRouter();
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ rowId: string; message: string } | null>(null);

  async function decide(id: string, decision: "approve" | "reject") {
    const rejectionReason = reason.trim();
    if (decision === "reject" && !rejectionReason) {
      setError({ rowId: id, message: t("reasonRequired") });
      return;
    }
    setBusy(id);
    setError(null);
    try {
      const response = await fetch(`/api/admin/product-compliance/${id}/${decision}`, {
        method: "PUT",
        headers: decision === "reject" ? { "content-type": "application/json" } : undefined,
        body: decision === "reject" ? JSON.stringify({ reason: rejectionReason }) : undefined,
      });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        setError({ rowId: id, message: body?.error ?? t("decisionFailed") });
        return;
      }
      setRejecting(null);
      setReason("");
      router.refresh();
    } catch {
      setError({ rowId: id, message: t("decisionFailed") });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Surface rung={1} className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-subtle p-4">
        <div>
          <h2 className="u-h3 text-ink-1">{t("title")}</h2>
          <p className="u-meta mt-1 text-ink-2">{t("description")}</p>
        </div>
        <StatusPill tone={rows.length ? "warning" : "neutral"}>{t("count", { count: rows.length })}</StatusPill>
      </div>

      {rows.length === 0 ? (
        <EmptyState eyebrow={t("empty.eyebrow")} headline={t("empty.headline")} body={t("empty.body")} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-start">
            <thead>
              <tr className="border-b border-subtle text-start">
                {(["product", "seller", "document", "submitted", "decision"] as const).map((key) => (
                  <th key={key} scope="col" className="u-label px-4 py-3 text-start text-ink-3">{t(`columns.${key}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle">
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="px-4 py-3 align-top"><span className="u-ui font-medium text-ink-1">{row.productName}</span></td>
                  <td className="u-meta px-4 py-3 align-top text-ink-2">{row.sellerName}</td>
                  <td className="px-4 py-3 align-top">
                    <a href={`/product-documents/${row.id}/view`} target="_blank" rel="noopener noreferrer" className="u-focus inline-flex max-w-[28ch] items-start gap-2 rounded-nested text-primary-ink hover:underline">
                      <span><span className="u-ui block font-medium">{t(`types.${row.type}`)}</span><span className="u-meta block truncate text-ink-3">{row.fileName}</span></span>
                      <ExternalLink className="mt-1 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="sr-only">{t("openNewTab")}</span>
                    </a>
                  </td>
                  <td className="u-meta px-4 py-3 align-top text-ink-2">{new Date(row.createdAt).toLocaleDateString()}</td>
                  <td className="px-4 py-3 align-top">
                    {rejecting === row.id ? (
                      <div className="w-72 space-y-2">
                        <Input label={t("reasonLabel")} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={2000} disabled={busy === row.id} />
                        <div className="flex gap-2">
                          <Button size="xs" variant="danger" disabled={busy === row.id} onClick={() => void decide(row.id, "reject")}>{t("confirmReject")}</Button>
                          <Button size="xs" variant="secondary" disabled={busy === row.id} onClick={() => { setRejecting(null); setReason(""); setError(null); }}>{t("cancel")}</Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button size="xs" variant="secondary" disabled={busy === row.id} onClick={() => void decide(row.id, "approve")}><Check className="h-3.5 w-3.5" aria-hidden="true" />{t("approve")}</Button>
                        <Button size="xs" variant="danger" disabled={busy === row.id} onClick={() => { setRejecting(row.id); setError(null); }}><X className="h-3.5 w-3.5" aria-hidden="true" />{t("reject")}</Button>
                      </div>
                    )}
                    {error?.rowId === row.id && <p role="alert" className="u-meta mt-2 text-danger-ink">{error.message}</p>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Surface>
  );
}
