import { NextResponse } from "next/server";
import { mintPasswordResetToken } from "@avenick/auth";
import { retrySellerInvitation } from "@avenick/database";
import { isRecordId } from "@avenick/utils";
import { getCurrentAdmin } from "@/lib/auth";
import {
  resolveSellerInvitationConfiguration,
  sendSellerSetupInvitation,
} from "@/lib/seller-invitation";

export const runtime = "nodejs";

export async function POST(_request: Request, props: { params: Promise<{ id: string }> }) {
  const admin = await getCurrentAdmin();
  if (!admin) return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
  const { id } = await props.params;
  if (!isRecordId(id)) return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
  const configuration = resolveSellerInvitationConfiguration();
  if (!configuration) {
    return NextResponse.json(
      { success: false, error: "Invitation email or portal origins are not configured." },
      { status: 503 },
    );
  }
  try {
    await retrySellerInvitation(id, admin.userId, async (candidate) => {
      const token = mintPasswordResetToken({ uid: candidate.userId, passwordHash: candidate.passwordHash });
      const setupUrl = new URL("/auth/reset-password", configuration.customerOrigin);
      setupUrl.searchParams.set("token", token);
      return sendSellerSetupInvitation({
        configuration,
        to: candidate.ownerEmail,
        ownerName: candidate.ownerName,
        businessName: candidate.businessName,
        setupUrl: setupUrl.toString(),
        locale: candidate.language === "AR" ? "ar" : "en",
      });
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invitation could not be sent";
    const conflict = /only a pending seller owner|no auditable invitation origin/i.test(message);
    return NextResponse.json(
      { success: false, error: conflict ? message : "Invitation could not be sent. The pending shell was kept for retry." },
      { status: conflict ? 409 : 502 },
    );
  }
}
