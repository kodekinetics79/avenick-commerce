"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { checkRateLimit, RATE_LIMITS } from "@avenick/auth/rate-limit";
import { disconnectUnit, resumeOnboarding, saveTaxProfile, startOnboarding, submitDocument } from "@avenick/database";
import { invoicingActor, type InvoicingActor } from "@/lib/invoicing-access";
import { failureState, field, type InvoicingState } from "@/lib/invoicing-failure";
import { zatcaText, type ZatcaTranslator } from "@/lib/zatca-text";

const translator = async () => (await getTranslations("sellerInvoicing")) as unknown as ZatcaTranslator;

const text = z.string().max(2000);
/** The columns the form edits. The logo is left out: the repository has no upload path for it. */
const profileSchema = z.object({
  vatStatus: z.enum(["UNKNOWN", "REGISTERED", "NOT_REGISTERED"]),
  residency: z.enum(["UNKNOWN", "KSA", "NON_RESIDENT"]),
  vatNumber: text,
  idScheme: text,
  idNumber: text,
  legalNameEn: text,
  legalNameAr: text,
  streetEn: text,
  streetAr: text,
  buildingNumber: text,
  plotIdentification: text,
  additionalStreet: text,
  districtEn: text,
  districtAr: text,
  cityEn: text,
  cityAr: text,
  postalZone: text,
  region: text,
  countryCode: text,
  businessCategory: text,
  branchName: text,
  paymentTerms: text,
  bankDetails: text,
  footerNote: text,
});

function refresh() {
  revalidatePath("/invoicing");
  revalidatePath("/invoices", "layout");
}

export async function saveProfileAction(_: InvoicingState, formData: FormData): Promise<InvoicingState> {
  const t = await translator();
  const actor = await invoicingActor();
  if ("refused" in actor) return { error: t("errors.permission") };
  const parsed = profileSchema.safeParse(
    Object.fromEntries(Object.keys(profileSchema.shape).map((name) => [name, field(formData, name)])),
  );
  if (!parsed.success) return { error: t("errors.invalid") };
  try {
    const { issues, noteIds } = await saveTaxProfile(
      actor.supplierKey,
      {
        ...parsed.data,
        autoIssueSimplified: formData.get("autoIssueSimplified") === "on",
        thirdPartyAccepted: formData.get("thirdPartyAccepted") === "on",
      },
      actor.actorId,
    );
    // Credit notes that the consent released. One that cannot be sent stays queued.
    for (const documentId of noteIds) {
      try {
        await submitDocument(documentId);
      } catch {
        // Shown on its invoice as waiting to be sent.
      }
    }
    refresh();
    return { ok: issues.length ? t("profile.savedIncomplete", { count: issues.length }) : t("profile.saved") };
  } catch (error) {
    return failureState(t, error, "saveProfile");
  }
}

const environmentSchema = z.enum(["SANDBOX", "SIMULATION", "PRODUCTION"]);
type UnitRef = { supplierKey: string; environment: z.infer<typeof environmentSchema>; actorId: string };

/** The signing unit is the account owner's alone. */
async function unitRequest(t: ZatcaTranslator, formData: FormData): Promise<{ unit: UnitRef; actor: InvoicingActor } | InvoicingState> {
  const actor = await invoicingActor();
  if ("refused" in actor) return { error: t("errors.permission") };
  if (!actor.isOwner) return { error: t("errors.ownerOnly") };
  const environment = environmentSchema.safeParse(formData.get("environment"));
  if (!environment.success) return { error: t("errors.invalid") };
  return { actor, unit: { supplierKey: actor.supplierKey, environment: environment.data, actorId: actor.actorId } };
}

type UnitState = Awaited<ReturnType<typeof startOnboarding>>;

function ran(t: ZatcaTranslator, state: UnitState, done: string): InvoicingState {
  refresh();
  if (state.unit?.lastError) return { error: zatcaText(t, state.unit.lastError) };
  const active = (state.status === "ACTIVE" || state.status === "RENEWAL_DUE") && !state.renewal;
  return active ? { ok: t(done) } : { error: t("unit.notFinished") };
}

export async function connectUnitAction(_: InvoicingState, formData: FormData): Promise<InvoicingState> {
  const t = await translator();
  const request = await unitRequest(t, formData);
  if (!("unit" in request)) return request;
  // The code is read here, passed on once, and never returned or logged.
  const otp = field(formData, "otp");
  if (!/^\d{6}$/.test(otp)) return { error: t("service.codeDigits") };
  const limit = await checkRateLimit(RATE_LIMITS.zatcaOnboarding, request.actor.supplierKey);
  if (!limit.ok) return { error: t("errors.rateLimited") };
  try {
    const state = await startOnboarding({ ...request.unit, otp, replaceActive: formData.get("replaceActive") === "on" });
    return ran(t, state, "unit.connected");
  } catch (error) {
    return failureState(t, error, "connectUnit");
  }
}

export async function resumeUnitAction(_: InvoicingState, formData: FormData): Promise<InvoicingState> {
  const t = await translator();
  const request = await unitRequest(t, formData);
  if (!("unit" in request)) return request;
  try {
    return ran(t, await resumeOnboarding(request.unit), "unit.resumed");
  } catch (error) {
    return failureState(t, error, "resumeUnit");
  }
}

export async function disconnectUnitAction(_: InvoicingState, formData: FormData): Promise<InvoicingState> {
  const t = await translator();
  const request = await unitRequest(t, formData);
  if (!("unit" in request)) return request;
  try {
    await disconnectUnit(request.unit);
    refresh();
    return { ok: t("unit.disconnected") };
  } catch (error) {
    return failureState(t, error, "disconnectUnit");
  }
}
