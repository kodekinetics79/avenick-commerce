import { ZatcaError } from "@avenick/database";
import { log } from "@avenick/observability";
import { zatcaIssueText, zatcaText, type ZatcaTranslator } from "@avenick/utils/zatca-text";

export type InvoicingState = { ok?: string; error?: string };

/**
 * What the seller is told when an action fails. A refusal the services worded is
 * translated; anything else says nothing about itself, and only its kind is
 * logged, so that no code, key or token can reach a page or a log.
 */
export function failureState(t: ZatcaTranslator, error: unknown, action: string): InvoicingState {
  if (error instanceof ZatcaError) {
    const issue = / is too long$/.test(error.message) ? error.issues[0] : undefined;
    return { error: issue ? zatcaIssueText(t, issue) : zatcaText(t, error.message) };
  }
  log.error("seller invoicing action failed", { scope: action, errorName: error instanceof Error ? error.name : "unknown" });
  return { error: t("errors.failed") };
}

/** One text field of a form, trimmed; a missing one or a file is empty. */
export function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}
