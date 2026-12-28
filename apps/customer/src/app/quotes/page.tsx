import Link from "next/link";
import { redirect } from "next/navigation";
import { getRFQsForBuyer } from "@avenick/database";

import { getPersonalRfqActor } from "./personal-rfq";

export const dynamic = "force-dynamic";

function money(value: unknown, currency: string) {
  if (value === null || value === undefined) return "Awaiting quote";
  const amount = Number(value);
  return Number.isFinite(amount)
    ? new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: 2 }).format(amount)
    : "Awaiting quote";
}

export default async function PersonalQuotesPage() {
  const actor = await getPersonalRfqActor();
  if (!actor) redirect("/login?callbackUrl=/quotes");

  // Do not add the actor's company here. Personal RFQs are visible only to the buyer who raised them.
  const rfqs = await getRFQsForBuyer({ buyerId: actor.userId });

  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-3">Personal buying</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink-1">My quote requests</h1>
          <p className="mt-2 text-ink-2">Requests made from your personal account only.</p>
        </div>
        <Link href="/quotes/new" className="rounded-lg bg-primary px-4 py-2.5 font-medium text-primary-foreground">
          Request a quote
        </Link>
      </div>

      {rfqs.length === 0 ? (
        <section className="mt-8 rounded-xl border border-dashed border-hairline bg-surface p-8 text-center">
          <h2 className="text-lg font-semibold text-ink-1">No personal requests yet</h2>
          <p className="mt-2 text-ink-2">Send a request to receive a supplier quote.</p>
          <Link href="/quotes/new" className="mt-5 inline-block font-medium text-primary-ink hover:underline">Start a quote request</Link>
        </section>
      ) : (
        <div className="mt-8 overflow-hidden rounded-xl border border-hairline bg-surface">
          <ul className="divide-y divide-hairline">
            {rfqs.map((rfq) => (
              <li key={rfq.id}>
                <Link href={`/quotes/${encodeURIComponent(rfq.id)}`} className="block p-5 transition hover:bg-neutral-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-mono text-sm text-ink-2">{rfq.rfqNumber}</p>
                      <p className="mt-1 font-medium text-ink-1">{rfq.items.map((item) => `${item.quantity}× ${item.nameEn}`).join(", ")}</p>
                      <p className="mt-1 text-sm text-ink-3">Created {rfq.createdAt.toLocaleDateString()}</p>
                    </div>
                    <div className="text-right">
                      <span className="inline-flex rounded-full bg-neutral-soft px-2.5 py-1 text-xs font-semibold text-ink-2">{rfq.status.replaceAll("_", " ")}</span>
                      {rfq.supplierQuotes.length > 0 && <p className="mt-2 text-xs text-ink-3">{rfq.acceptedQuoteId ? "Accepted quote" : "Latest supplier response"}</p>}
                      <p className="mt-2 text-sm font-medium text-ink-1">{money(rfq.totalQuoted, rfq.currency)}</p>
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </main>
  );
}
