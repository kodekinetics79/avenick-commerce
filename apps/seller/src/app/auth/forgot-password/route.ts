import { NextResponse } from "next/server";
import { portalUrl } from "@avenick/utils/portal-config";

/**
 * Seller recovery is owned by the customer portal, the only portal with the
 * mail-enabled reset flow. Resolve the destination on the server and keep the
 * Seller login link same-origin: public URL variables are not reliably present
 * in a client bundle at hydration time, and branching the link on that value
 * made the server and client render different login trees.
 */
export function GET() {
  const destination = portalUrl("customer", "/auth/forgot-password");
  return destination
    ? NextResponse.redirect(destination, 307)
    : NextResponse.json(
        {
          success: false,
          error: "Customer account recovery is not configured for this deployment",
        },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
}
