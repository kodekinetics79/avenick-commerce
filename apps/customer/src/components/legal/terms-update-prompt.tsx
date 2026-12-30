import { needsTermsAcceptance } from "@avenick/auth/terms-acceptance";
import { TermsUpdateBanner } from "@avenick/ui";
import { auth } from "@/lib/auth-instance";
import { acceptTermsAction } from "./terms-update-actions";

export async function TermsUpdatePrompt({ locale }: { locale: string }) {
  if (!(await needsTermsAcceptance(await auth()))) return null;
  return <TermsUpdateBanner locale={locale} termsHref="/terms" privacyHref="/privacy" accept={acceptTermsAction} />;
}
