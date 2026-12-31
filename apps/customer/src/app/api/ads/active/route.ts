import { NextResponse } from "next/server";
import { listActiveAdCampaigns } from "@avenick/database";

export const dynamic = "force-dynamic";

/** Booked video ads that are running now. The browser picks one per visitor. */
export async function GET() {
  try {
    return NextResponse.json(
      { success: true, data: await listActiveAdCampaigns() },
      { headers: { "Cache-Control": "public, s-maxage=60" } },
    );
  } catch (error) {
    // An ad must never break the page it sits on.
    console.error("[ads] could not list active campaigns", error);
    return NextResponse.json({ success: true, data: [] }, { headers: { "Cache-Control": "no-store" } });
  }
}
