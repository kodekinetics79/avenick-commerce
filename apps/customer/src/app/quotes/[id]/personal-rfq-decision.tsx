"use client";

import { personalQuoteCopy } from "../personal-copy";
import { useLocale } from "next-intl";
import { useActionState, useEffect, useId } from "react";
import { useRouter } from "next/navigation";

import { decidePersonalRfq, type PersonalRfqActionState } from "../actions";

const INITIAL_STATE: PersonalRfqActionState = {};

export function PersonalRfqDecision({ rfqId, quoteVersion, quoteId, fingerprint }: { rfqId: string; quoteVersion: number; quoteId?: string; fingerprint?: string }) {
  const locale = useLocale();
  const c = personalQuoteCopy(locale);
  const headingId = useId();
  const router = useRouter();
  const [state, action, pending] = useActionState(decidePersonalRfq, INITIAL_STATE);

  useEffect(() => {
    if (state.decided) router.refresh();
  }, [router, state.decided]);

  return (
    <section className="rounded-xl border border-hairline bg-surface p-5" aria-labelledby={headingId}>
      <h2 id={headingId} className="text-lg font-semibold text-ink-1">{c.respond}</h2>
      <p className="mt-1 text-sm text-ink-2">{c.decisionHelp}</p>
      <form action={action} className="mt-4 flex flex-wrap items-center gap-3">
        {quoteId && <input type="hidden" name="quoteId" value={quoteId} />}
        {fingerprint && <input type="hidden" name="expectedFingerprint" value={fingerprint} />}
        <input type="hidden" name="rfqId" value={rfqId} />
        <input type="hidden" name="expectedQuoteVersion" value={quoteVersion} />
        <button name="decision" value="ACCEPTED" disabled={pending} className="rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground disabled:opacity-60">
          {c.accept}
        </button>
        {!quoteId && <button name="decision" value="REJECTED" disabled={pending} className="rounded-lg border border-hairline px-4 py-2 font-medium text-ink-1 disabled:opacity-60">
          {c.reject}
        </button>}
      </form>
      {state.error && <p role="alert" className="mt-3 text-sm text-danger-ink">{state.error}</p>}
      {state.decided && <p role="status" className="mt-3 text-sm text-success-ink">{state.decided === "ACCEPTED" ? c.acceptedReceipt : c.rejectedReceipt}</p>}
    </section>
  );
}
