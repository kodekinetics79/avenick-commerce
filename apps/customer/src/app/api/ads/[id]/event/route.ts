import { checkRateLimit, clientIpFrom } from "@avenick/auth/rate-limit";
import { recordAdEvent } from "@avenick/database";

/** Counts one showing or click of a running video ad. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const type = new URL(request.url).searchParams.get("type");
  if (type !== "view" && type !== "click") return new Response(null, { status: 400 });

  // Advertisers are shown these numbers, so one address cannot inflate them freely.
  const limit = await checkRateLimit({ name: "ad-event", limit: 30, windowMs: 60_000 }, clientIpFrom(request.headers));
  if (!limit.ok) return new Response(null, { status: 429 });

  const { id } = await params;
  await recordAdEvent(id, type);
  return new Response(null, { status: 204 });
}
