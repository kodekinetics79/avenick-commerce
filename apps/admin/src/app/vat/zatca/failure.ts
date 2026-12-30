import { getTranslations } from "next-intl/server";
import { ZatcaError } from "@avenick/database";
import { log } from "@avenick/observability";
import type { ActionState } from "@avenick/ui/invoicing/action-form";
import { zatcaIssueText, zatcaText, type ZatcaTranslator } from "@avenick/utils/zatca-text";

export const zatcaTranslator = async () => (await getTranslations("adminZatca")) as unknown as ZatcaTranslator;

/** What an id posted by a form may look like. */
export const RECORD_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** One text field of a form, trimmed; a missing one or a file is empty. */
export function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

/**
 * What the administrator is told when an action fails. A refusal the services
 * worded is translated; anything else says nothing about itself, and only its
 * kind is logged, so that no code, key or token can reach a page or a log.
 */
export function failureState(t: ZatcaTranslator, error: unknown, action: string): ActionState {
  if (error instanceof ZatcaError) {
    const issue = / is too long$/.test(error.message) ? error.issues[0] : undefined;
    return { error: issue ? zatcaIssueText(t, issue) : zatcaText(t, error.message) };
  }
  log.error("admin invoicing action failed", { scope: action, errorName: error instanceof Error ? error.name : "unknown" });
  return { error: t("errors.failed") };
}

/** Says what became of signed documents that were just sent. */
export function sentState(t: ZatcaTranslator, outcomes: string[]): ActionState {
  if (outcomes.includes("REJECTED")) return { error: t("invoice.sent.refused") };
  const accepted = outcomes.every((status) => status === "REPORTED" || status === "CLEARED");
  return { ok: t(accepted ? "invoice.sent.accepted" : "invoice.sent.queued") };
}
