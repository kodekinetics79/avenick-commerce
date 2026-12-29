"use client";

import { personalQuoteCopy } from "../personal-copy";
import { useLocale } from "next-intl";
import { PrivacyNotice } from "@/components/legal/privacy-notice";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { creationAttempt, finishCreationAttempt, readCreationAttempt } from "../../b2b/purchase-orders/new/creation-attempt";
import { useRouter } from "next/navigation";

import { submitPersonalRfq, type PersonalRfqActionState } from "../actions";
import type { PersonalRfqProductSeed } from "../personal-rfq";

const INITIAL_STATE: PersonalRfqActionState = {};

export function PersonalRfqForm({ buyerId, product, sellers }: { buyerId: string; product: PersonalRfqProductSeed | null; sellers: Array<{ id: string; businessNameEn: string }> }) {
  const locale = useLocale();
  const c = personalQuoteCopy(locale);
  const [selected, setSelected] = useState<string[]>([]);
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const completed = useRef<{ scope: string; signature: string; state: PersonalRfqActionState } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const scope = JSON.stringify(["personal-rfq", buyerId]);
  useEffect(() => {
    try {
      const stored = readCreationAttempt(scope);
      const entries: Array<[string, string]> = stored ? JSON.parse(stored.signature) : [];
      const values = new Map(entries);
      if ((values.get("productId") ?? null) === (product?.id ?? null)) {
        for (const [name, value] of entries) {
          const element = formRef.current?.elements.namedItem(name);
          if (element instanceof HTMLInputElement && element.type !== "checkbox" && element.type !== "hidden") {
            element.value = value; element.defaultValue = value;
          } else if (element instanceof HTMLTextAreaElement) {
            element.value = value; element.defaultValue = value;
          } else if (element instanceof HTMLSelectElement) element.value = value;
        }
        setSelected(entries.filter(([name]) => name === "inviteSellerIds").map(([, value]) => value));
      }
      setReady(true);
    } catch { setReady(false); }
  }, [scope, product?.id]);
  const [state, action, pending] = useActionState(async (previous: PersonalRfqActionState, form: FormData) => {
    const signature = JSON.stringify([...form.entries()].filter(([key]) => key !== "creationKey")
      .map(([key, value]) => [key, String(value).trim()]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
    if (completed.current?.scope === scope && completed.current.signature === signature) return completed.current.state;
    try {
      const attempt = creationAttempt(scope, signature);
      form.set("creationKey", attempt.key);
      const result = await submitPersonalRfq(previous, form);
      if (result.rfqId) {
        completed.current = { scope, signature, state: result };
        finishCreationAttempt(attempt);
      }
      return result;
    } catch { return { error: c.createFailed }; }
  }, INITIAL_STATE);

  useEffect(() => {
    if (state.rfqId) router.push(`/quotes/${encodeURIComponent(state.rfqId)}`);
  }, [router, state.rfqId]);

  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
      <Link href="/quotes" className="text-sm font-medium text-primary-ink hover:underline">
        {c.back}
      </Link>
      <p className="mt-8 text-xs font-semibold uppercase tracking-[0.14em] text-ink-3">{c.eyebrow}</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink-1">{c.request}</h1>
      <p className="mt-2 max-w-xl text-ink-2">
        {c.private}
      </p>

      <form ref={formRef} onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        // Keep fields after a failed server action; React's form action resets
        // uncontrolled inputs even when the action returns a validation error.
        startTransition(() => action(form));
      }} className="mt-8 space-y-6 rounded-xl border border-hairline bg-surface p-5 shadow-sm sm:p-7">
        {product && <input type="hidden" name="productId" value={product.id} />}
        <section aria-labelledby="quote-item-heading">
          <h2 id="quote-item-heading" className="text-lg font-semibold text-ink-1">{c.need}</h2>
          {product && (
            <p className="mt-2 rounded-lg bg-neutral-soft p-3 text-sm text-ink-2">
              {c.catalogue} <span className="font-medium text-ink-1">{product.nameEn}</span>
              {product.sku ? ` (${product.sku})` : ""}
            </p>
          )}
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="text-sm font-medium text-ink-1">{c.description}</span>
              <input
                name="nameEn"
                required
                readOnly={Boolean(product)}
                defaultValue={product?.nameEn ?? ""}
                className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-ink-1 read-only:bg-neutral-soft"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-ink-1">{c.quantity}</span>
              <input
                name="quantity"
                type="number"
                min="1"
                max="1000000"
                required
                defaultValue={product?.moq ?? 1}
                className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-ink-1"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-ink-1">{c.currency}</span>
              <select name="currency" defaultValue="AED" className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-ink-1">
                <option value="AED">AED</option>
                <option value="SAR">SAR</option>
                <option value="QAR">QAR</option>
                <option value="KWD">KWD</option>
                <option value="OMR">OMR</option>
                <option value="BHD">BHD</option>
                <option value="USD">USD</option>
              </select>
            </label>
            <label className="block sm:col-span-2">
              <span className="text-sm font-medium text-ink-1">{c.itemDetails} <span className="font-normal text-ink-3">{c.optional}</span></span>
              <textarea name="itemNotes" rows={3} maxLength={500} className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-ink-1" />
            </label>
          </div>
        </section>

        <fieldset className="border-t border-hairline pt-6">
          <legend className="text-lg font-semibold text-ink-1">{c.invite}</legend>
          <p className="mb-3 text-sm text-ink-2">{c.supplierHelp}</p>
          {sellers.length === 0 && <p role="status">{c.noSuppliers}</p>}
          {sellers.map((seller) => (
            <label key={seller.id} className="flex min-h-11 items-center gap-3">
              <input type="checkbox" name="inviteSellerIds" value={seller.id} checked={selected.includes(seller.id)}
                disabled={pending || (selected.length === 3 && !selected.includes(seller.id))}
                onChange={(event) => setSelected(event.target.checked ? [...selected, seller.id] : selected.filter((id) => id !== seller.id))} />
              {seller.businessNameEn}
            </label>
          ))}
        </fieldset>

        <section aria-labelledby="request-details-heading" className="border-t border-hairline pt-6">
          <h2 id="request-details-heading" className="text-lg font-semibold text-ink-1">{c.details}</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-sm font-medium text-ink-1">{c.responseDue}</span>
              <input name="responseDueAt" type="date" required defaultValue={new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)} className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-ink-1" />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-ink-1">{c.awardDue}</span>
              <input name="awardByAt" type="date" required defaultValue={new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10)} className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-ink-1" />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-ink-1">{c.requiredBy} <span className="font-normal text-ink-3">{c.optional}</span></span>
              <input name="requiredBy" type="date" className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-ink-1" />
            </label>
            <label className="block sm:col-span-2">
              <span className="text-sm font-medium text-ink-1">{c.message} <span className="font-normal text-ink-3">{c.optional}</span></span>
              <textarea name="notes" rows={4} maxLength={2000} className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-ink-1" />
            </label>
          </div>
        </section>

        {state.error && <p role="alert" className="rounded-lg bg-danger-soft p-3 text-sm text-danger-ink">{state.error}</p>}
        <PrivacyNotice locale={locale} />
        <button type="submit" disabled={!ready || pending || selected.length === 0} className="rounded-lg bg-primary px-4 py-2.5 font-medium text-primary-foreground disabled:opacity-60">
          {pending ? c.submitting : c.submit}
        </button>
      </form>
    </div>
  );
}
