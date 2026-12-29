import { personalQuoteCopy, personalQuoteStatus } from "../personal-copy";
import { getLocale } from "next-intl/server";
import { b2bFormats } from "@/components/b2b/format";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getRFQForBuyer } from "@avenick/database";

import { PersonalRfqDecision } from "./personal-rfq-decision";
import { getPersonalRfqActor } from "../personal-rfq";

export const dynamic = "force-dynamic";

function money(value: unknown, currency: string, locale: string) {
  if (value === null || value === undefined) return personalQuoteCopy(locale).notQuoted;
  const amount = Number(value);
  return Number.isFinite(amount)
    ? new Intl.NumberFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { style: "currency", currency }).format(amount)
    : personalQuoteCopy(locale).notQuoted;
}

export default async function PersonalRfqDetailPage(props: { params: Promise<{ id: string }> }) {
  const locale = await getLocale();
  const c = personalQuoteCopy(locale);
  const f = b2bFormats(locale);
  const actor = await getPersonalRfqActor();
  if (!actor) redirect("/login?callbackUrl=/quotes");
  const { id } = await props.params;

  // No companyId: a company membership must never widen this personal route.
  const rfq = await getRFQForBuyer({ rfqId: id, buyerId: actor.userId });
  if (!rfq) notFound();

  const now = Date.now();
  const decisionPending = rfq.status === "QUOTED" || rfq.status === "NEGOTIATING";
  const canDecide = decisionPending && [rfq.awardByAt, rfq.expiresAt].every((date) => !date || date.getTime() > now);
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Link href="/quotes" className="text-sm font-medium text-primary-ink hover:underline">{c.back}</Link>
      <div className="mt-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-sm text-ink-3">{rfq.rfqNumber}</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink-1">{c.detailTitle}</h1>
          <p className="mt-2 text-ink-2">{c.created} {f.date(rfq.createdAt)}</p>
        </div>
        <span className="rounded-full bg-neutral-soft px-3 py-1.5 text-sm font-semibold text-ink-2">{personalQuoteStatus(rfq.status, locale)}</span>
      </div>

      <div className="mt-8 space-y-5">
        <section className="rounded-xl border border-hairline bg-surface p-5">
          <h2 className="text-lg font-semibold text-ink-1">{c.items}</h2>
          <ul className="mt-3 divide-y divide-hairline">
            {rfq.items.map((item) => (
              <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                <p className="font-medium text-ink-1">{item.quantity}× {item.nameEn}</p>
                {item.notes && <p className="mt-1 text-sm text-ink-2">{item.notes}</p>}
              </li>
            ))}
          </ul>
          {rfq.notes && <p className="mt-5 border-t border-hairline pt-4 text-sm whitespace-pre-line text-ink-2">{rfq.notes}</p>}
        </section>

        {rfq.invitations.length === 0 && <section className="rounded-xl border border-hairline bg-surface p-5">
          <h2 className="text-lg font-semibold text-ink-1">{c.supplierQuote}</h2>
          {rfq.seller ? (
            <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="font-medium text-ink-1">{rfq.seller.businessNameEn}</p>
                <p className="mt-1 text-sm text-ink-2">{c.version} {rfq.quoteVersion}</p>
              </div>
              <p className="text-lg font-semibold text-ink-1">{money(rfq.totalQuoted, rfq.currency, locale)}</p>
            </div>
          ) : (
            <p className="mt-2 text-ink-2">{c.waitingPrice}</p>
          )}
        </section>}

        {rfq.invitations.length > 0 && rfq.supplierQuotes.length === 0 && rfq.status !== "REJECTED" && (
          <p role="status" className="text-ink-2">{c.waitingSuppliers}</p>
        )}
        {rfq.supplierQuotes.map((quote) => (
          <section key={quote.id} className="rounded-xl border border-hairline bg-surface p-5">
            <h2 className="text-lg font-semibold text-ink-1">{quote.seller.businessNameEn}</h2>
            <p className="mt-2 text-ink-2">{c.revision} {quote.revision} · {locale === "ar" ? personalQuoteStatus(quote.status, locale) : quote.status.toLowerCase()} · {c.validUntil} {f.dateTime(quote.validUntil)}</p>
            <ul className="mt-3 space-y-2 text-ink-2">
              {quote.items.map((item) => <li key={item.id}>{item.quantity}× {item.nameEn} ({item.sku}) — {money(item.lineTotal, quote.currency, locale)}</li>)}
            </ul>
            <p className="mt-3 text-sm text-ink-2">{c.subtotal} {money(quote.subtotal, quote.currency, locale)} · {c.vat} {money(quote.vatAmount, quote.currency, locale)} · {c.freight} {money(quote.freightAmount, quote.currency, locale)} + {c.vat} {money(quote.freightVatAmount, quote.currency, locale)}</p>
            <p className="mt-2 text-lg font-semibold text-ink-1">{c.total} {money(quote.total, quote.currency, locale)}</p>
            <p className="mt-2 text-sm text-ink-2">{c.leadTime} {quote.leadTimeDays} {c.days} · {c.paymentTerms} {quote.paymentTermsDays} {c.days}</p>
            {quote.notes && <p className="mt-2 whitespace-pre-line text-ink-2">{quote.notes}</p>}
            {decisionPending && quote.status === "SUBMITTED" && (!canDecide || quote.validUntil.getTime() <= now) && (
              <p role="status" className="mt-3 text-sm text-danger-ink">{c.expired}</p>
            )}
            {canDecide && quote.status === "SUBMITTED" && quote.validUntil.getTime() > now && <PersonalRfqDecision rfqId={rfq.id} quoteVersion={rfq.quoteVersion} quoteId={quote.id} fingerprint={quote.commercialFingerprint} />}
          </section>
        ))}
        {canDecide && rfq.invitations.length === 0 && <PersonalRfqDecision rfqId={rfq.id} quoteVersion={rfq.quoteVersion} />}

        <section className="rounded-xl border border-hairline bg-surface p-5">
          <h2 className="text-lg font-semibold text-ink-1">{c.conversation}</h2>
          {rfq.messages.length === 0 ? (
            <p className="mt-2 text-ink-2">{c.noMessages}</p>
          ) : (
            <ol className="mt-3 space-y-3">
              {rfq.messages.map((message) => (
                <li key={message.id} className="rounded-lg bg-neutral-soft p-3">
                  <p className="whitespace-pre-line text-ink-1">{message.body}</p>
                  <p className="mt-1 text-xs text-ink-3">{f.dateTime(message.createdAt)}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
