import { needsTermsAcceptance } from "@avenick/auth/terms-acceptance";
import { TermsUpdateBanner } from "@avenick/ui";
import { portalUrl } from "@avenick/utils/portal-config";
import { auth } from "@/lib/auth-instance";
import { acceptTermsAction } from "./terms-update-actions";

export async function TermsUpdatePrompt({ locale }: { locale: string }) {
  if (!(await needsTermsAcceptance(await auth(), ["SELLER_OWNER", "SELLER_STAFF"]))) return null;
  const termsHref = portalUrl("customer", "/terms");
  const privacyHref = portalUrl("customer", "/privacy");
  // Nobody can agree to a document they cannot open.
  if (!termsHref || !privacyHref) return null;
  return <TermsUpdateBanner locale={locale} termsHref={termsHref} privacyHref={privacyHref} accept={acceptTermsAction} />;
}
