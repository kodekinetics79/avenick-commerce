import { selfOrigin } from "@avenick/utils/portal-config";
import { buildAiDiscovery } from "@/components/seo/ai-discovery";

export const dynamic = "force-dynamic";

export function GET(): Response {
  const origin = selfOrigin("customer");
  if (!origin) {
    return new Response("AI discovery is unavailable until the storefront origin is configured.\n", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  return new Response(buildAiDiscovery(origin), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
