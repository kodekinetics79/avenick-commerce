import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { expireUnpaidBankTransferOrders } from "@avenick/database";
import { log } from "@avenick/observability";

export const dynamic = "force-dynamic";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** The scheduler's credential. With no CRON_SECRET configured there is none, so nothing is accepted. */
function authorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));
}

/** Daily: cancel unpaid bank-transfer orders past their deadline and release their stock. */
export async function GET(request: Request) {
  if (!authorised(request)) {
    return NextResponse.json({ success: false, error: "Unauthorised" }, { status: 401 });
  }
  const result = await expireUnpaidBankTransferOrders();
  if (result.failed.length > 0) {
    log.error("bank transfer expiry left orders behind", new Error(result.failed.join(", ")), {
      scope: "cron.expireBankTransfers",
    });
  }
  return NextResponse.json(
    {
      success: result.failed.length === 0,
      expired: result.expired.length,
      failed: result.failed.length,
      releasedUnits: result.releasedUnits,
    },
    { status: result.failed.length === 0 ? 200 : 500 },
  );
}
