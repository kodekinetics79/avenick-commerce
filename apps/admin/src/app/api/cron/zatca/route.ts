/**
 * The daily run that sends what is still unsent to ZATCA and finishes what an
 * earlier run missed. Scheduled in vercel.json; the middleware lets this one path
 * through without a login, so the secret here is the whole of its protection.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { submitDueDocuments } from "@avenick/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BATCH = 100;
/** Nothing is sent past this; what is left of the function's limit is for saving the last answer. */
const BUDGET_MS = 45_000;

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Compared as digests, so that neither the length nor the content shows in the time taken. */
function authorised(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  return !!secret && timingSafeEqual(digest(header ?? ""), digest(`Bearer ${secret}`));
}

export async function GET(request: Request) {
  if (!authorised(request.headers.get("authorization"))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const deadline = Date.now() + BUDGET_MS;
  const total = { submitted: 0, failed: 0, runs: 0 };
  try {
    for (let worked = 1; worked > 0 && Date.now() < deadline; ) {
      const { submitted, failed } = await submitDueDocuments(BATCH, { deadline });
      worked = submitted + failed;
      total.submitted += submitted;
      total.failed += failed;
      total.runs += 1;
    }
  } catch (error) {
    console.error(`[zatca] the scheduled run stopped: ${error instanceof Error ? error.name : "unknown"}`);
    return Response.json({ error: "The run did not finish" }, { status: 500 });
  }
  console.log(`[zatca] scheduled run: ${total.submitted} sent, ${total.failed} not sent, ${total.runs} run(s)`);
  return Response.json(total);
}
