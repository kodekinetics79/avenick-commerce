import { platformName, selfOrigin } from "@avenick/utils/portal-config";
import { sourcingGuides } from "@/content/sourcing-guides";
import { guideFeed } from "@/components/seo/guide-discovery";

export const dynamic = "force-dynamic";

export function GET() {
  const origin = selfOrigin("customer");
  if (!origin) return new Response("Storefront origin is not configured.", { status: 503, headers: { "Cache-Control": "no-store" } });
  return new Response(guideFeed(sourcingGuides, origin, platformName()), {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
