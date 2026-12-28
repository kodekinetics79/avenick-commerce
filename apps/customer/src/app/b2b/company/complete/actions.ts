"use server";

import { requireDurableSessionGate } from "@avenick/auth/durable-session-gate";
import { redirect } from "next/navigation";
import { z } from "zod";
import { AuditAction, Country, db, lockCompanyApprovalRows } from "@avenick/database";
import { claimableDomainOf } from "@avenick/utils";
import { auth } from "@/lib/auth-instance";
import { actionT } from "@/components/b2b/action-i18n";

const Schema = z.object({
  nameEn: z.string().trim().min(2).max(160),
  nameAr: z.string().trim().max(160).optional(),
  crNumber: z.string().trim().min(2).max(80),
  vatNumber: z.string().trim().max(80).optional(),
  industry: z.enum([
    "INDUSTRIAL_SUPPLIES",
    "ELECTRONICS",
    "OFFICE_SUPPLIES",
    "SAFETY_PPE",
    "FOOD_HOSPITALITY",
    "BUILDING_MATERIALS",
    "HEALTHCARE",
    "RETAIL",
    "MANUFACTURING",
    "TECHNOLOGY",
    "OTHER",
  ]),
  size: z.enum(["MICRO", "SMALL", "MEDIUM", "LARGE", "ENTERPRISE"]),
  country: z.nativeEnum(Country),
  city: z.string().trim().min(2).max(100),
});

export type CompleteCompanyResult = {
  ok: boolean;
  error?: string;
  fieldErrors?: Record<string, string>;
};

export async function completeCompanyAction(formData: FormData): Promise<CompleteCompanyResult> {
  const t = await actionT();
  const session = await auth();
  const actorId = (session?.user as { id?: string } | undefined)?.id;
  if (!actorId) return { ok: false, error: t("act.companyComplete.signIn") };

  const parsed = Schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const fieldErrors = Object.fromEntries(
      Object.entries(parsed.error.flatten().fieldErrors).map(([key]) => [
        key,
        t("act.companyComplete.value"),
      ]),
    );
    return { ok: false, error: t("act.companyComplete.fields"), fieldErrors };
  }

  try {
    await db.$transaction(async (tx) => {
      // Resolve the company first, then acquire the same governance lock used by
      // platform-admin status decisions. Re-read everything after the lock so a
      // concurrent verify/suspend action cannot be overwritten back to review.
      const subject = await tx.companyMember.findUnique({
        where: { userId: actorId },
        select: { companyId: true },
      });
      if (!subject) throw new Error("NOT_ALLOWED");
      await lockCompanyApprovalRows(tx, [subject.companyId]);

      const member = await tx.companyMember.findUnique({
        where: { userId: actorId },
        include: {
          company: true,
          user: { select: { email: true, role: true, status: true, deletedAt: true, sessionsValidAfter: true } },
        },
      });
      if (
        !member ||
        !member.isActive ||
        member.role !== "COMPANY_ADMIN" ||
        !["CONSUMER", "COMPANY_ADMIN", "COMPANY_BUYER", "COMPANY_APPROVER"].includes(
          member.user.role,
        ) ||
        !requireDurableSessionGate(session, member.user) ||
        member.user.deletedAt
      ) {
        throw new Error("NOT_ALLOWED");
      }
      if (member.company.deletedAt || member.company.status !== "INFO_REQUESTED")
        throw new Error("WRONG_STATE");

      const input = parsed.data;
      const updated = await tx.company.updateMany({
        where: { id: member.companyId, status: "INFO_REQUESTED", deletedAt: null },
        data: {
          nameEn: input.nameEn,
          nameAr: input.nameAr || null,
          crNumber: input.crNumber,
          vatNumber: input.vatNumber || null,
          industry: input.industry,
          size: input.size,
          country: input.country,
          city: input.city,
          emailDomains: [claimableDomainOf(member.user.email)].filter((v): v is string =>
            Boolean(v),
          ),
          status: "PENDING_VERIFICATION",
          submittedAt: new Date(),
          reviewNotes: null,
        },
      });
      if (updated.count !== 1) throw new Error("WRONG_STATE");
      await tx.auditLog.create({
        data: {
          actorId,
          companyId: member.companyId,
          entityType: "Company",
          entityId: member.companyId,
          action: AuditAction.UPDATE,
          before: { status: "INFO_REQUESTED" },
          after: { status: "PENDING_VERIFICATION", source: "company_owner_completion" },
        },
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message === "NOT_ALLOWED")
      return { ok: false, error: t("act.companyComplete.ownerOnly") };
    if (error instanceof Error && error.message === "WRONG_STATE")
      return {
        ok: false,
        error:
          t("act.companyComplete.wrongState"),
      };
    if (error && typeof error === "object" && "code" in error && error.code === "P2002")
      return {
        ok: false,
        error:
          t("act.companyComplete.duplicate"),
      };
    return {
      ok: false,
      error: t("act.companyComplete.failed"),
    };
  }

  redirect("/b2b/register");
}
