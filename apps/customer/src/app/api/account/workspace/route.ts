import { NextResponse } from "next/server";
import { log } from "@avenick/observability";
import { db } from "@avenick/database";
import { isSessionRevoked, sessionIssuedAtSeconds } from "@avenick/auth/session-revocation";
import { auth } from "@/lib/auth-instance";
import { projectAccountWorkspaceState } from "@/lib/account-workspace-state";

export const dynamic = "force-dynamic";
const PRIVATE_NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * Read-only account navigation state. This endpoint intentionally does not use
 * a session role as B2B authority: the current CompanyMember, Company and join
 * request rows are the durable source for the menu the buyer sees.
 */
export async function GET() {
  try {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) {
      return NextResponse.json(
        { success: false, error: "Authentication required" },
        { status: 401, headers: PRIVATE_NO_STORE },
      );
    }

    const user = await db.user.findUnique({
      where: { id: userId },
      select: {
        role: true,
        status: true,
        deletedAt: true,
        sessionsValidAfter: true,
        companyMember: {
          select: {
            role: true,
            isActive: true,
            company: {
              select: { id: true, nameEn: true, nameAr: true, status: true, deletedAt: true },
            },
          },
        },
        companyJoinRequest: {
          select: {
            status: true,
            company: {
              select: { id: true, nameEn: true, nameAr: true, status: true, deletedAt: true },
            },
          },
        },
      },
    });

    if (!user || isSessionRevoked(sessionIssuedAtSeconds(session), user.sessionsValidAfter)) {
      return NextResponse.json(
        { success: false, error: "Authentication required" },
        { status: 401, headers: PRIVATE_NO_STORE },
      );
    }

    return NextResponse.json(
      {
        success: true,
        data: projectAccountWorkspaceState({
          user,
          membership: user.companyMember,
          joinRequest: user.companyJoinRequest,
        }),
      },
      { headers: PRIVATE_NO_STORE },
    );
  } catch (error) {
    log.error("account workspace failed", error, { path: "/api/account/workspace" });
    return NextResponse.json(
      { success: false, error: "Unable to load account workspace" },
      { status: 500, headers: PRIVATE_NO_STORE },
    );
  }
}
