import { NextResponse } from "next/server";
import { countUnreadNotifications } from "@avenick/database";
import { log } from "@avenick/observability";
import { signedInBuyerId } from "@/lib/signed-in-buyer";

export const dynamic = "force-dynamic";
const PRIVATE_NO_STORE = { "Cache-Control": "private, no-store" };

/** The unread count for the header badge. */
export async function GET() {
  try {
    const buyerId = await signedInBuyerId();
    if (!buyerId) {
      return NextResponse.json({ success: false, error: "Authentication required" }, { status: 401, headers: PRIVATE_NO_STORE });
    }
    return NextResponse.json(
      { success: true, data: { unread: await countUnreadNotifications(buyerId) } },
      { headers: PRIVATE_NO_STORE },
    );
  } catch (error) {
    log.error("notification count failed", error, { path: "/api/account/notifications" });
    return NextResponse.json({ success: false, error: "Unable to load notifications" }, { status: 500, headers: PRIVATE_NO_STORE });
  }
}
