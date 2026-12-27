"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, CheckCircle2, FileText, Upload } from "lucide-react";
import type { Country, DocumentStatus, DocumentType } from "@avenick/database";
import { Button, Eyebrow, Field, Input, StatusPill, Surface, type PillTone } from "@avenick/ui";
import { UPLOAD_POLICIES } from "@avenick/utils/browser-upload-policy";
import { recordProductDocumentAction } from "@/app/products/product-documents/actions";

const DOCUMENT_TYPES: readonly DocumentType[] = [
  "DATASHEET",
  "SASO_CERTIFICATE",
  "SFDA_APPROVAL",
  "HALAL_CERTIFICATE",
  "ESMA_CERTIFICATE",
  "ISO_CERTIFICATE",
  "OTHER",
];
const COUNTRIES: readonly Country[] = ["AE", "SA", "QA", "KW", "OM", "BH"];
const POLICY = UPLOAD_POLICIES["product-document"];
const STATUS_TONE: Record<DocumentStatus, PillTone> = {
  APPROVED: "success",
  PENDING_REVIEW: "warning",
  REJECTED: "danger",
  EXPIRED: "danger",
};
const SELECT_CLASS =
  "u-focus h-11 w-full border border-input bg-surface-1 px-3 text-ui text-ink-1 outline-none disabled:opacity-50";

export interface ProductDocumentRow {
  id: string;
  type: DocumentType;
  fileName: string;
  status: DocumentStatus;
  issuingBody: string | null;
  certificateNo: string | null;
  validFrom: string | null;
  validUntil: string | null;
  countries: Country[];
  rejectionReason: string | null;
  createdAt: string;
}

export function ProductDocumentsPanel({
  productId,
  documents,
  uploadsEnabled,
}: {
  productId: string;
  documents: ProductDocumentRow[];
  uploadsEnabled: boolean;
}) {
  const t = useTranslations("sellerCatalog.productDocuments");
  const locale = useLocale();
  const formatDate = (iso: string) => new Date(iso).toLocaleDateString(locale, { timeZone: "UTC" });
  const now = Date.now();
  const router = useRouter();
  const typeId = useId();
  const fileId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [type, setType] = useState<DocumentType>("DATASHEET");
  const [file, setFile] = useState<File | null>(null);
  const [issuingBody, setIssuingBody] = useState("");
  const [certificateNo, setCertificateNo] = useState("");
  const [validFrom, setValidFrom] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [countries, setCountries] = useState<Country[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  function toggleCountry(country: Country) {
    setCountries((current) =>
      current.includes(country) ? current.filter((value) => value !== country) : [...current, country],
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    setDone(null);
    if (!file) return setNotice(t("errors.chooseFile"));
    if (file.size > POLICY.maxBytes) return setNotice(t("errors.tooLarge"));

    setBusy(true);
    try {
      const presign = await fetch("/api/uploads/presign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          purpose: "product-document",
          filename: file.name,
          contentType: file.type,
          size: file.size,
        }),
      });
      const grant = (await presign.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        data?: { key?: string; url?: string; headers?: Record<string, string> };
      } | null;
      const key = grant?.data?.key;
      const url = grant?.data?.url;
      if (!presign.ok || typeof key !== "string" || typeof url !== "string") {
        setNotice(grant?.error ?? t("errors.uploadUnavailable"));
        return;
      }

      const put = await fetch(url, { method: "PUT", body: file, headers: grant?.data?.headers }).catch(() => null);
      if (!put?.ok) {
        setNotice(t("errors.uploadFailed"));
        return;
      }

      const result = await recordProductDocumentAction({
        productId,
        type,
        fileKey: key,
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type,
        issuingBody,
        certificateNo,
        validFrom: validFrom || null,
        validUntil: validUntil || null,
        countries,
      });
      if (!result.ok) {
        setNotice(result.error);
        return;
      }

      setDone(t("queued"));
      setFile(null);
      setIssuingBody("");
      setCertificateNo("");
      setValidFrom("");
      setValidUntil("");
      setCountries([]);
      if (fileRef.current) fileRef.current.value = "";
      router.refresh();
    } catch {
      setNotice(t("errors.uploadUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Surface rung={1} className="space-y-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Eyebrow className="mb-1">{t("eyebrow")}</Eyebrow>
          <h2 className="u-h3 text-ink-1">{t("title")}</h2>
          <p className="u-meta mt-1 max-w-prose text-ink-2">{t("description")}</p>
        </div>
        <StatusPill tone={documents.some((row) => row.status === "PENDING_REVIEW") ? "warning" : "neutral"}>
          {t("count", { count: documents.length })}
        </StatusPill>
      </div>

      {documents.length === 0 ? (
        <div className="flex items-start gap-3 border-y border-subtle py-4 text-ink-2">
          <FileText className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="u-meta">{t("empty")}</p>
        </div>
      ) : (
        <ul className="divide-y divide-subtle border-y border-subtle">
          {documents.map((document) => {
            const status =
              document.status === "APPROVED" && document.validUntil && new Date(document.validUntil).getTime() <= now
                ? "EXPIRED"
                : document.status;
            return (
              <li key={document.id} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
                <div className="min-w-0">
                  <p className="u-ui truncate font-medium text-ink-1">{document.fileName}</p>
                  <p className="u-meta text-ink-3">
                    {t(`types.${document.type}`)} · {formatDate(document.createdAt)}
                  </p>
                  {document.validUntil && <p className="u-meta text-ink-2">{t("validUntil", { date: formatDate(document.validUntil) })}</p>}
                  {document.rejectionReason && <p className="u-meta mt-1 text-danger-ink">{document.rejectionReason}</p>}
                </div>
                <StatusPill tone={STATUS_TONE[status]}>{t(`status.${status}`)}</StatusPill>
              </li>
            );
          })}
        </ul>
      )}

      {!uploadsEnabled ? (
        <Surface role="status" rung={2} tone="warning" className="flex items-start gap-2 p-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="u-meta text-warning-ink">{t("storageUnavailable")}</p>
        </Surface>
      ) : (
        <form onSubmit={submit} className="space-y-4" aria-busy={busy}>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label={t("typeLabel")} htmlFor={typeId} required>
              <select id={typeId} className={SELECT_CLASS} value={type} onChange={(event) => setType(event.target.value as DocumentType)} disabled={busy}>
                {DOCUMENT_TYPES.map((value) => <option key={value} value={value}>{t(`types.${value}`)}</option>)}
              </select>
            </Field>
            <Field label={t("fileLabel")} htmlFor={fileId} required hint={t("fileHint")}>
              <input id={fileId} ref={fileRef} type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" required disabled={busy} onChange={(event) => setFile(event.target.files?.[0] ?? null)} className="u-focus block w-full text-ui text-ink-2" />
            </Field>
            <Input label={t("issuerLabel")} value={issuingBody} onChange={(event) => setIssuingBody(event.target.value)} disabled={busy} maxLength={200} />
            <Input label={t("referenceLabel")} value={certificateNo} onChange={(event) => setCertificateNo(event.target.value)} disabled={busy} maxLength={120} />
            <Input type="date" label={t("validFromLabel")} value={validFrom} onChange={(event) => setValidFrom(event.target.value)} disabled={busy} />
            <Input type="date" label={t("validUntilLabel")} value={validUntil} onChange={(event) => setValidUntil(event.target.value)} disabled={busy} min={validFrom || undefined} />
          </div>

          <fieldset>
            <legend className="u-label mb-2 text-ink-1">{t("countriesLabel")}</legend>
            <div className="flex flex-wrap gap-2">
              {COUNTRIES.map((country) => (
                <label key={country} className="u-focus inline-flex items-center gap-2 rounded-nested border border-subtle px-3 py-2 text-ui text-ink-2">
                  <input type="checkbox" checked={countries.includes(country)} onChange={() => toggleCountry(country)} disabled={busy} />
                  {t(`countries.${country}`)}
                </label>
              ))}
            </div>
          </fieldset>

          {notice && <p role="alert" className="u-meta text-danger-ink">{notice}</p>}
          {done && <p role="status" className="u-meta inline-flex items-center gap-2 text-success-ink"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />{done}</p>}
          <div>
            <Button type="submit" variant="primary" disabled={busy}>
              <Upload className="h-4 w-4" aria-hidden="true" />
              {busy ? t("uploading") : t("submit")}
            </Button>
          </div>
        </form>
      )}
    </Surface>
  );
}
