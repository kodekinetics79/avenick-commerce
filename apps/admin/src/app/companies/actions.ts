"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  AuditAction,
  Country,
  db,
  requireCurrentAdminActor,
} from "@avenick/database";
import { mintInviteToken, INVITE_ACCEPT_PAGE_PATH } from "@avenick/auth/invite-token";
import { claimableDomainOf } from "@avenick/utils";
import { portalOrigin } from "@avenick/utils/portal-config";
import { requireAdminSession } from "@/lib/auth";

const CreateCompanySchema = z.object({
  companyName: z.string().trim().min(2, "Enter the company name").max(160),
  ownerFirstName: z.string().trim().min(1, "Enter the owner's first name").max(80),
  ownerLastName: z.string().trim().min(1, "Enter the owner's last name").max(80),
  ownerEmail: z.string().trim().toLowerCase().email("Enter a valid work email").max(254),
  country: z.nativeEnum(Country),
  city: z.string().trim().min(2, "Enter the city").max(100),
  crNumber: z.string().trim().max(80).optional(),
});

export type CreateCompanyResult = {
  ok: boolean;
  error?: string;
  fieldErrors?: Record<string, string>;
  inviteUrl?: string;
  companyName?: string;
};

export async function createCompanyAction(formData: FormData): Promise<CreateCompanyResult> {
  const { userId } = await requireAdminSession();
  const parsed = CreateCompanySchema.safeParse({
    companyName: formData.get("companyName"),
    ownerFirstName: formData.get("ownerFirstName"),
    ownerLastName: formData.get("ownerLastName"),
    ownerEmail: formData.get("ownerEmail"),
    country: formData.get("country"),
    city: formData.get("city"),
    crNumber: String(formData.get("crNumber") ?? "").trim() || undefined,
  });
  if (!parsed.success) {
    const fieldErrors = Object.fromEntries(
      Object.entries(parsed.error.flatten().fieldErrors)
        .map(([key, messages]) => [key, messages?.[0]])
        .filter((entry): entry is [string, string] => Boolean(entry[1])),
    );
    return { ok: false, error: "Check the highlighted fields.", fieldErrors };
  }

  const input = parsed.data;
  // This action runs in the admin app but addresses the customer portal. Using
  // selfOrigin would legitimately pick the admin app's NEXTAUTH_URL.
  const origin = portalOrigin("customer");
  if (!origin) return { ok: false, error: "The customer portal URL is not configured, so an onboarding link cannot be created." };

  try {
    const created = await db.$transaction(async (tx) => {
      await requireCurrentAdminActor(tx, userId);
      const existing = await tx.user.findUnique({ where: { email: input.ownerEmail }, select: { id: true } });
      if (existing) throw new Error("OWNER_EMAIL_EXISTS");

      const company = await tx.company.create({
        data: {
          nameEn: input.companyName,
          crNumber: input.crNumber,
          industry: "OTHER",
          size: "SMALL",
          country: input.country,
          city: input.city,
          status: "INFO_REQUESTED",
          emailDomains: [claimableDomainOf(input.ownerEmail)].filter((v): v is string => Boolean(v)),
          reviewNotes: "Company created by an administrator; profile completion requested from the company owner.",
        },
      });
      const owner = await tx.user.create({
        data: {
          email: input.ownerEmail,
          firstName: input.ownerFirstName,
          lastName: input.ownerLastName,
          role: "COMPANY_ADMIN",
          status: "PENDING",
          language: "EN",
          companyMember: {
            create: { companyId: company.id, role: "COMPANY_ADMIN", isActive: true },
          },
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          companyId: company.id,
          entityType: "Company",
          entityId: company.id,
          action: AuditAction.CREATE,
          after: {
            status: company.status,
            nameEn: company.nameEn,
            country: company.country,
            city: company.city,
            ownerUserId: owner.id,
            source: "admin_manual",
          },
        },
      });
      // Mint before the transaction commits. If signing is misconfigured the
      // whole transaction rolls back, so the UI can truthfully promise that a
      // failed create leaves no owner or company behind.
      const token = mintInviteToken({ uid: owner.id, passwordHash: owner.passwordHash });
      return { company, token };
    });

    const inviteUrl = new URL(INVITE_ACCEPT_PAGE_PATH, origin);
    inviteUrl.searchParams.set("token", created.token);
    revalidatePath("/companies");
    return { ok: true, inviteUrl: inviteUrl.toString(), companyName: created.company.nameEn };
  } catch (error) {
    if (error instanceof Error && error.message === "OWNER_EMAIL_EXISTS") {
      return { ok: false, error: "That email already belongs to an account.", fieldErrors: { ownerEmail: "Use an email that is not already registered." } };
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return { ok: false, error: "A company with that registration number already exists in this country." };
    }
    return { ok: false, error: "The company could not be created. No partial account was saved." };
  }
}
