"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, Field, Input } from "@avenick/ui";
import { useB2BT } from "@/components/b2b/use-b2b-t";
import type { B2BKey } from "@/components/b2b/messages";
import { recordCompanyDocumentAction } from "./actions";

export type UploadType = { value: string; label: string; expires: boolean };

const SELECT_CLASS =
  "h-11 w-full border border-input bg-surface-1 px-3 text-ui text-ink-1 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/** Tomorrow as YYYY-MM-DD in the viewer's calendar, the floor of the date input. */
function tomorrowIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Presign, PUT the bytes to storage, then record the object key. */
export function CompanyDocumentUploadForm({
  types,
  initialType,
  maxBytes,
  accept,
}: {
  types: readonly UploadType[];
  initialType: string;
  maxBytes: number;
  accept: string;
}) {
  const t = useB2BT();
  const router = useRouter();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [type, setType] = React.useState(initialType);
  const [file, setFile] = React.useState<File | null>(null);
  const [expiryDate, setExpiryDate] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  const selected = types.find((option) => option.value === type);
  const maxMb = Math.round(maxBytes / (1024 * 1024));

  async function upload(chosen: File, option: UploadType): Promise<B2BKey | string | null> {
    const grant = await fetch("/api/uploads/presign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ purpose: "company-document", filename: chosen.name, contentType: chosen.type, size: chosen.size }),
    });
    const body = (await grant.json().catch(() => null)) as {
      error?: string;
      data?: { key: string; url: string; headers: Record<string, string> };
    } | null;
    // The server's own reason (wrong type, too large, no storage) is the actionable part.
    if (!grant.ok || !body?.data) return body?.error ?? t("companyDocs.error.upload");
    const put = await fetch(body.data.url, { method: "PUT", body: chosen, headers: body.data.headers });
    if (!put.ok) return t("companyDocs.error.upload");
    const result = await recordCompanyDocumentAction({
      type: option.value,
      fileKey: body.data.key,
      fileName: chosen.name,
      fileSize: chosen.size,
      mimeType: chosen.type,
      expiryDate: option.expires && expiryDate ? expiryDate : null,
    });
    return result.ok ? null : result.error;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setDone(false);
    if (!file || !selected) return setError(t("companyDocs.error.chooseFile"));
    if (file.size > maxBytes) return setError(t("companyDocs.error.tooLarge", { max: String(maxMb) }));
    setBusy(true);
    try {
      const failure = await upload(file, selected);
      if (failure) return setError(failure);
      setDone(true);
      setFile(null);
      setExpiryDate("");
      if (fileRef.current) fileRef.current.value = "";
      router.refresh();
    } catch {
      setError(t("companyDocs.error.upload"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-x-4 sm:grid-cols-2" aria-busy={busy}>
      <Field id="company-document-type" label={t("companyDocs.field.type")} required>
        {(a11y) => (
          <select {...a11y} className={SELECT_CLASS} value={type} onChange={(e) => setType(e.target.value)} disabled={busy}>
            {types.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      {selected?.expires ? (
        <Field id="company-document-expiry" label={t("companyDocs.field.expiry")} hint={t("companyDocs.field.expiryHint")}>
          {(a11y) => (
            <Input {...a11y} type="date" min={tomorrowIso()} value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} disabled={busy} />
          )}
        </Field>
      ) : null}
      <Field
        id="company-document-file"
        label={t("companyDocs.field.file")}
        hint={t("companyDocs.field.fileHint", { max: String(maxMb) })}
        required
        className="sm:col-span-2"
      >
        {(a11y) => (
          <input
            {...a11y}
            ref={fileRef}
            type="file"
            accept={accept}
            className="u-focus block w-full rounded-nested text-ui text-ink-2 file:me-3 file:rounded-nested file:border-0 file:bg-surface-1 file:px-3 file:py-1.5 file:text-ui file:font-medium file:text-ink-1"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            disabled={busy}
          />
        )}
      </Field>
      {error && (
        <p role="alert" className="u-meta sm:col-span-2 rounded-nested border border-danger-rule bg-danger/10 px-3 py-2 text-danger-ink">
          {error}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={busy}>
          {busy ? t("companyDocs.uploading") : t("companyDocs.submit")}
        </Button>
        <p role="status" className="u-meta text-ink-2">
          {done ? t("companyDocs.uploaded") : ""}
        </p>
      </div>
    </form>
  );
}
