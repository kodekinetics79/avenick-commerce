"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { checkRateLimit, RATE_LIMITS } from "@avenick/auth/rate-limit";
import {
  PLATFORM_SUPPLIER_KEY,
  disconnectUnit,
  resumeOnboarding,
  saveTaxProfile,
  startOnboarding,
  submitDocument,
  verifyTaxProfile,
} from "@avenick/database";
import type { ActionState } from "@avenick/ui/invoicing/action-form";
import { taxProfileFields } from "@avenick/utils/zatca-form";
import { zatcaText, type ZatcaTranslator } from "@avenick/utils/zatca-text";
import { getCurrentAdmin } from "@/lib/auth";
import { RECORD_ID, failureState, field, sentState, zatcaTranslator } from "./failure";

/** Every action asks who is calling before it reads anything from the form. */
async function run(
  action: string,
  work: (t: ZatcaTranslator, adminId: string) => Promise<ActionState>,
): Promise<ActionState> {
  const t = await zatcaTranslator();
  const admin = await getCurrentAdmin();
  if (!admin) return { error: t("errors.permission") };
  try {
    return await work(t, admin.userId);
  } catch (error) {
    return failureState(t, error, action);
  } finally {
    revalidatePath("/vat", "layout");
  }
}

export async function savePlatformProfileAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return run("saveProfile", async (t, adminId) => {
    const fields = taxProfileFields(formData);
    if (!fields) return { error: t("errors.invalid") };
    const { issues, noteIds } = await saveTaxProfile(PLATFORM_SUPPLIER_KEY, fields, adminId);
    for (const documentId of noteIds) {
      try {
        await submitDocument(documentId, { actor: { actorId: adminId, supplierKey: PLATFORM_SUPPLIER_KEY } });
      } catch {
        // It stays in the queue.
      }
    }
    return { ok: issues.length ? t("profile.savedIncomplete", { count: issues.length }) : t("profile.saved") };
  });
}

const environmentSchema = z.enum(["SANDBOX", "SIMULATION", "PRODUCTION"]);
type UnitRef = { supplierKey: string; environment: z.infer<typeof environmentSchema>; actorId: string };

/** The unit is always the platform's own; a form names only the environment. */
function unitAction(
  action: string,
  formData: FormData,
  work: (t: ZatcaTranslator, unit: UnitRef) => Promise<ActionState>,
) {
  return run(action, async (t, actorId) => {
    const environment = environmentSchema.safeParse(formData.get("environment"));
    if (!environment.success) return { error: t("errors.invalid") };
    return work(t, { supplierKey: PLATFORM_SUPPLIER_KEY, environment: environment.data, actorId });
  });
}

function ran(t: ZatcaTranslator, state: Awaited<ReturnType<typeof startOnboarding>>, done: string): ActionState {
  if (state.unit?.lastError) return { error: zatcaText(t, state.unit.lastError) };
  const active = (state.status === "ACTIVE" || state.status === "RENEWAL_DUE") && !state.renewal;
  return active ? { ok: t(done) } : { error: t("unit.notFinished") };
}

export async function connectUnitAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return unitAction("connectUnit", formData, async (t, unit) => {
    // The code is read here, passed on once, and never returned or logged.
    const otp = field(formData, "otp");
    if (!/^\d{6}$/.test(otp)) return { error: t("service.codeDigits") };
    const limit = await checkRateLimit(RATE_LIMITS.zatcaOnboarding, unit.supplierKey);
    if (!limit.ok) return { error: t("errors.rateLimited") };
    const state = await startOnboarding({ ...unit, otp, replaceActive: formData.get("replaceActive") === "on" });
    return ran(t, state, "unit.connected");
  });
}

export async function resumeUnitAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return unitAction("resumeUnit", formData, async (t, unit) => {
    // Resuming calls the authority as connecting does, so it draws on the same budget.
    const limit = await checkRateLimit(RATE_LIMITS.zatcaOnboarding, unit.supplierKey);
    if (!limit.ok) return { error: t("errors.rateLimited") };
    return ran(t, await resumeOnboarding(unit), "unit.resumed");
  });
}

export async function disconnectUnitAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return unitAction("disconnectUnit", formData, async (t, unit) => {
    await disconnectUnit(unit);
    return { ok: t("unit.disconnected") };
  });
}

/** Sends a waiting document of any supplier. Sending names no person and signs nothing. */
export async function retryDocumentAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return run("retryDocument", async (t, adminId) => {
    const documentId = field(formData, "documentId");
    if (!RECORD_ID.test(documentId)) return { error: t("errors.invalid") };
    return sentState(t, [await submitDocument(documentId, {
      actor: { actorId: adminId, platformAdmin: true },
    })]);
  });
}

export async function verifyProfileAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return run("verifyProfile", async (t, adminId) => {
    const supplierKey = field(formData, "supplierKey");
    const seen = new Date(field(formData, "updatedAt"));
    if (!RECORD_ID.test(supplierKey) || supplierKey === PLATFORM_SUPPLIER_KEY || Number.isNaN(seen.getTime())) {
      return { error: t("errors.invalid") };
    }
    await verifyTaxProfile(supplierKey, adminId, seen);
    return { ok: t("sellers.verifiedDone") };
  });
}
