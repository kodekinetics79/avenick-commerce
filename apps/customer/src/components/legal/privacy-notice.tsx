import Link from "next/link";
import { privacyNoticeCopy } from "./consent-copy";

/** One line beside a form that collects personal data. Opens apart so typed input survives. */
export function PrivacyNotice({ locale }: { locale?: string }) {
  const t = privacyNoticeCopy(locale);
  return (
    <p className="u-meta text-ink-3">
      {t.text}{" "}
      <Link href="/privacy" target="_blank" className="u-focus rounded-nested font-medium text-primary-ink underline underline-offset-4">
        {t.link}
        <span className="sr-only"> {t.newTab}</span>
      </Link>
    </p>
  );
}
