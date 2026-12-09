"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { mintPasswordResetToken } from "@avenick/auth";
import {
  Country,
  Language,
  SellerType,
  createSellerAccount,
  isSellerRegistrationConflictError,
} from "@avenick/database";
import { requireAdminSession } from "@/lib/auth";
import {
  resolveSellerInvitationConfiguration,
  sendSellerSetupInvitation,
} from "@/lib/seller-invitation";

const ACTION_COPY = {
  en: {
    business: "Enter the business name", cr: "Enter the commercial registration number", city: "Enter the city",
    first: "Enter the owner's first name", last: "Enter the owner's last name", email: "Enter a valid owner email",
    check: "Check the highlighted fields.", unavailable: "Seller invitation email delivery or the customer/seller portal origin is not configured. No seller account was saved.",
    createFailed: "This seller could not be created.", duplicateEmail: "An account with this owner email already exists.", duplicateCr: "A seller with this commercial registration number already exists.", duplicatePhone: "An account with this phone number already exists.",
    deliveryFailed: "The invitation could not be sent, so no seller account was saved. Check email configuration and retry.",
    rollbackFailed: "Email delivery failed and the pending seller shell could not be removed safely. Review the seller queue before retrying.",
    auditPending: "The provider accepted the invitation, but its receipt could not be finalized in the audit record. The setup link remains valid.",
  },
  ar: {
    business: "أدخل اسم النشاط", cr: "أدخل رقم السجل التجاري", city: "أدخل المدينة",
    first: "أدخل الاسم الأول للمالك", last: "أدخل اسم عائلة المالك", email: "أدخل بريداً صالحاً للمالك",
    check: "تحقق من الحقول المحددة.", unavailable: "لم تُهيأ خدمة بريد دعوات البائع أو عنوان بوابة العميل/البائع. لم يُحفظ حساب بائع.",
    createFailed: "تعذر إنشاء هذا البائع.", duplicateEmail: "يوجد حساب بهذا البريد للمالك.", duplicateCr: "يوجد بائع بهذا السجل التجاري.", duplicatePhone: "يوجد حساب بهذا الرقم الهاتفي.",
    deliveryFailed: "تعذر إرسال الدعوة، لذلك لم يُحفظ حساب بائع. تحقق من إعدادات البريد وأعد المحاولة.",
    rollbackFailed: "فشل تسليم البريد وتعذر حذف حساب البائع المعلّق بأمان. راجع قائمة البائعين قبل إعادة المحاولة.",
    auditPending: "قبل مزوّد البريد الدعوة، لكن تعذر تثبيت إيصالها في سجل التدقيق. يظل رابط الإعداد صالحاً.",
  },
} as const;

function createSellerInvitationSchema(locale: "ar" | "en") {
  const t = ACTION_COPY[locale];
  return z.object({
    businessNameEn: z.string().trim().min(2, t.business).max(160),
    businessNameAr: z.string().trim().max(160).optional(),
    crNumber: z.string().trim().min(2, t.cr).max(80),
    vatNumber: z.string().trim().max(80).optional(),
    type: z.nativeEnum(SellerType),
    country: z.nativeEnum(Country),
    city: z.string().trim().min(2, t.city).max(100),
    ownerFirstName: z.string().trim().min(1, t.first).max(80),
    ownerLastName: z.string().trim().min(1, t.last).max(80),
    ownerEmail: z.string().trim().toLowerCase().email(t.email).max(254),
    phone: z.string().trim().max(32).optional(),
    language: z.nativeEnum(Language),
  });
}

export type CreateSellerInvitationResult = {
  ok: boolean;
  error?: string;
  fieldErrors?: Record<string, string>;
  businessName?: string;
  ownerEmail?: string;
  warning?: string;
};

function optional(formData: FormData, name: string): string | undefined {
  const value = String(formData.get(name) ?? "").trim();
  return value || undefined;
}

export async function createSellerInvitationAction(
  formData: FormData,
): Promise<CreateSellerInvitationResult> {
  // Resolve durable admin authority before revealing deployment configuration
  // or touching any seller input. createSellerAccount repeats this check under
  // the database transaction and locks the actor against concurrent revocation.
  const { userId } = await requireAdminSession();
  const adminLocale = formData.get("adminLocale") === "ar" ? "ar" : "en";
  const t = ACTION_COPY[adminLocale];
  const parsed = createSellerInvitationSchema(adminLocale).safeParse({
    businessNameEn: String(formData.get("businessNameEn") ?? ""),
    businessNameAr: optional(formData, "businessNameAr"),
    crNumber: String(formData.get("crNumber") ?? ""),
    vatNumber: optional(formData, "vatNumber"),
    type: formData.get("type"),
    country: formData.get("country"),
    city: String(formData.get("city") ?? ""),
    ownerFirstName: String(formData.get("ownerFirstName") ?? ""),
    ownerLastName: String(formData.get("ownerLastName") ?? ""),
    ownerEmail: String(formData.get("ownerEmail") ?? ""),
    phone: optional(formData, "phone"),
    language: formData.get("language"),
  });
  if (!parsed.success) {
    const fieldErrors = Object.fromEntries(
      Object.entries(parsed.error.flatten().fieldErrors)
        .map(([key, messages]) => [key, messages?.[0]])
        .filter((entry): entry is [string, string] => Boolean(entry[1])),
    );
    return { ok: false, error: t.check, fieldErrors };
  }

  const configuration = resolveSellerInvitationConfiguration();
  if (!configuration) {
    return {
      ok: false,
      error: t.unavailable,
    };
  }

  const input = parsed.data;
  try {
    const created = await createSellerAccount({
      businessNameEn: input.businessNameEn,
      businessNameAr: input.businessNameAr,
      crNumber: input.crNumber,
      vatNumber: input.vatNumber,
      type: input.type,
      country: input.country,
      city: input.city,
      firstName: input.ownerFirstName,
      lastName: input.ownerLastName,
      email: input.ownerEmail,
      phone: input.phone,
      language: input.language,
      passwordHash: null,
      status: "PENDING_REVIEW",
    }, userId, {
      deliverInvitation: async (candidate) => {
        const token = mintPasswordResetToken({
          uid: candidate.userId,
          passwordHash: candidate.passwordHash,
        });
        const setupUrl = new URL("/auth/reset-password", configuration.customerOrigin);
        setupUrl.searchParams.set("token", token);
        return sendSellerSetupInvitation({
          configuration,
          to: candidate.ownerEmail,
          ownerName: input.ownerFirstName,
          businessName: input.businessNameEn,
          setupUrl: setupUrl.toString(),
          locale: input.language === "AR" ? "ar" : "en",
        });
      },
    });
    revalidatePath("/sellers");
    return {
      ok: true,
      businessName: input.businessNameEn,
      ownerEmail: input.ownerEmail,
      ...(created.auditFinalized === false ? { warning: t.auditPending } : {}),
    };
  } catch (error) {
    if (isSellerRegistrationConflictError(error)) {
      const field = error.field === "email"
        ? "ownerEmail"
        : error.field;
      const label = error.field === "email"
        ? t.duplicateEmail
        : error.field === "crNumber"
          ? t.duplicateCr
          : t.duplicatePhone;
      return { ok: false, error: t.createFailed, fieldErrors: { [field]: label } };
    }
    if (error instanceof Error && error.name === "SellerInvitationRollbackError") {
      return { ok: false, error: t.rollbackFailed };
    }
    return {
      ok: false,
      error: t.deliveryFailed,
    };
  }
}
