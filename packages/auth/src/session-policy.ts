export type AuthAppName = "customer" | "seller" | "admin";

const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60;
const TWELVE_HOURS_SECONDS = 12 * 60 * 60;

export function sessionMaxAgeSeconds(app: AuthAppName) {
  return app === "admin" ? TWELVE_HOURS_SECONDS : THIRTY_DAYS_SECONDS;
}

/** Admin access expires from the credential check, not from the latest refresh. */
export function sessionBeyondAbsoluteLifetime(
  app: AuthAppName,
  issuedAtSeconds: number | null,
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  if (app !== "admin") return false;
  if (issuedAtSeconds === null) return true;
  return nowSeconds - issuedAtSeconds >= TWELVE_HOURS_SECONDS;
}
