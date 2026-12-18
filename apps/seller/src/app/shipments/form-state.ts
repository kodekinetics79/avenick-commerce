export type ShipmentFormError = "changed" | "ineligible" | "permission" | "invalid" | "unknown";
export type ShipmentFormState = { error?: ShipmentFormError; saved?: boolean };

/** Only known domain messages are classified; no raw internal error reaches a seller. */
export function shipmentFormError(error: unknown): ShipmentFormError {
  const message = error instanceof Error ? error.message : "";
  if (/changed|already exists/i.test(message)) return "changed";
  if (/not eligible|before pickup|advance order fulfillment|not found/i.test(message)) return "ineligible";
  if (/current seller authority|current seller permission/i.test(message)) return "permission";
  if (/too long|invalid/i.test(message)) return "invalid";
  return "unknown";
}
