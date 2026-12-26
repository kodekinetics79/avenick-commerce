import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getRFQForBuyer } from "@avenick/database";

import { PersonalRfqDecision } from "./personal-rfq-decision";
import { getPersonalRfqActor } from "../personal-rfq";

export const dynamic = "force-dynamic";

function money(value: unknown, currency: string) {
  if (value === null || value === undefined) return "Not quoted yet";
  const amount = Number(value);
  return Number.isFinite(amount)
    ? new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: 2 }).format(amount)
    : "Not quoted yet";
}

export default async function PersonalRfqDetailPage(props: { params: Promise<{ id: string }> }) {
  const actor = await getPersonalRfqActor();
  if (!actor) redirect("/login?callbackUrl=/quotes");
  const { id } = await props.params;

  // No companyId: a company membership must never widen this personal route.
  const rfq = await getRFQForBuyer({ rfqId: id, buyerId: actor.userId });
  if (!rfq) notFound();

  const canDecide = rfq.status === "QUOTED" || rfq.status === "NEGOTIATING";
  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Link href="/quotes" className="text-sm font-medium text-primary-ink hover:underline">← My personal quotes</Link>
      <div className="mt-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-sm text-ink-3">{rfq.rfqNumber}</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink-1">Quote request</h1>
          <p className="mt-2 text-ink-2">Created {rfq.createdAt.toLocaleDateString()}</p>
        </div>
        <span className="rounded-full bg-neutral-soft px-3 py-1.5 text-sm font-semibold text-ink-2">{rfq.status.replaceAll("_", " ")}</span>
      </div>

      <div className="mt-8 space-y-5">
        <section className="rounded-xl border border-hairline bg-surface p-5">
          <h2 className="text-lg font-semibold text-ink-1">Requested items</h2>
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

        <section className="rounded-xl border border-hairline bg-surface p-5">
          <h2 className="text-lg font-semibold text-ink-1">Supplier quote</h2>
          {rfq.seller ? (
            <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="font-medium text-ink-1">{rfq.seller.businessNameEn}</p>
                <p className="mt-1 text-sm text-ink-2">Quote version {rfq.quoteVersion}</p>
              </div>
              <p className="text-lg font-semibold text-ink-1">{money(rfq.totalQuoted, rfq.currency)}</p>
            </div>
          ) : (
            <p className="mt-2 text-ink-2">We will show the supplier and price here when a quote arrives.</p>
          )}
        </section>

        {canDecide && <PersonalRfqDecision rfqId={rfq.id} quoteVersion={rfq.quoteVersion} />}

        <section className="rounded-xl border border-hairline bg-surface p-5">
          <h2 className="text-lg font-semibold text-ink-1">Conversation</h2>
          {rfq.messages.length === 0 ? (
            <p className="mt-2 text-ink-2">No messages yet.</p>
          ) : (
            <ol className="mt-3 space-y-3">
              {rfq.messages.map((message) => (
                <li key={message.id} className="rounded-lg bg-neutral-soft p-3">
                  <p className="whitespace-pre-line text-ink-1">{message.body}</p>
                  <p className="mt-1 text-xs text-ink-3">{message.createdAt.toLocaleString()}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </main>
  );
}
