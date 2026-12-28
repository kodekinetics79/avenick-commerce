"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { submitPersonalRfq, type PersonalRfqActionState } from "../actions";
import type { PersonalRfqProductSeed } from "../personal-rfq";

const INITIAL_STATE: PersonalRfqActionState = {};

export function PersonalRfqForm({ product, sellers }: { product: PersonalRfqProductSeed | null; sellers: Array<{ id: string; businessNameEn: string }> }) {
  const [selected, setSelected] = useState<string[]>([]);
  const router = useRouter();
  const [state, action, pending] = useActionState(submitPersonalRfq, INITIAL_STATE);

  useEffect(() => {
    if (state.rfqId) router.push(`/quotes/${encodeURIComponent(state.rfqId)}`);
  }, [router, state.rfqId]);

  return (
    <main className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
      <Link href="/quotes" className="text-sm font-medium text-primary-ink hover:underline">
        ← My personal quotes
      </Link>
      <p className="mt-8 text-xs font-semibold uppercase tracking-[0.14em] text-ink-3">Personal buying</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink-1">Request a quote</h1>
      <p className="mt-2 max-w-xl text-ink-2">
        This request stays in your personal account. It is not shared with your company workspace.
      </p>

      <form action={action} className="mt-8 space-y-6 rounded-xl border border-hairline bg-surface p-5 shadow-sm sm:p-7">
        {product && <input type="hidden" name="productId" value={product.id} />}
        <section aria-labelledby="quote-item-heading">
          <h2 id="quote-item-heading" className="text-lg font-semibold text-ink-1">What do you need?</h2>
          {product && (
            <p className="mt-2 rounded-lg bg-neutral-soft p-3 text-sm text-ink-2">
              Product selected from the catalogue: <span className="font-medium text-ink-1">{product.nameEn}</span>
              {product.sku ? ` (${product.sku})` : ""}
            </p>
          )}
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="text-sm font-medium text-ink-1">Item description</span>
              <input
                name="nameEn"
                required
                readOnly={Boolean(product)}
                defaultValue={product?.nameEn ?? ""}
                className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-ink-1 read-only:bg-neutral-soft"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-ink-1">Quantity</span>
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
              <span className="text-sm font-medium text-ink-1">Currency</span>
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
              <span className="text-sm font-medium text-ink-1">Item details <span className="font-normal text-ink-3">(optional)</span></span>
              <textarea name="itemNotes" rows={3} maxLength={500} className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-ink-1" />
            </label>
          </div>
        </section>

        <fieldset className="border-t border-hairline pt-6">
          <legend className="text-lg font-semibold text-ink-1">Invite suppliers</legend>
          <p className="mb-3 text-sm text-ink-2">Choose 1–3 public marketplace suppliers. Only these suppliers receive your request.</p>
          {sellers.length === 0 && <p role="status">No suppliers are currently available.</p>}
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
          <h2 id="request-details-heading" className="text-lg font-semibold text-ink-1">Request details</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-sm font-medium text-ink-1">Supplier response deadline</span>
              <input name="responseDueAt" type="date" required defaultValue={new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)} className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-ink-1" />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-ink-1">Award deadline</span>
              <input name="awardByAt" type="date" required defaultValue={new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10)} className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-ink-1" />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-ink-1">Required by <span className="font-normal text-ink-3">(optional)</span></span>
              <input name="requiredBy" type="date" className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-ink-1" />
            </label>
            <label className="block sm:col-span-2">
              <span className="text-sm font-medium text-ink-1">Message to supplier <span className="font-normal text-ink-3">(optional)</span></span>
              <textarea name="notes" rows={4} maxLength={2000} className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-ink-1" />
            </label>
          </div>
        </section>

        {state.error && <p role="alert" className="rounded-lg bg-danger-soft p-3 text-sm text-danger-ink">{state.error}</p>}
        <button type="submit" disabled={pending || selected.length === 0} className="rounded-lg bg-primary px-4 py-2.5 font-medium text-primary-foreground disabled:opacity-60">
          {pending ? "Submitting request…" : "Request quote"}
        </button>
      </form>
    </main>
  );
}
