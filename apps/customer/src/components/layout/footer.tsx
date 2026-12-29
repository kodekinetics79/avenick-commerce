import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Mail, ArrowRight, LifeBuoy, FileText } from "lucide-react";
import { BrandLockup, Button, Divider, Eyebrow, FieldWell } from "@avenick/ui";
import { platformContacts, platformName } from "@avenick/utils/portal-config";
import { SELLER_REGISTER_URL } from "@/lib/portal-urls";
import { companyRegistration } from "@/lib/company";
import { CookieSettingsButton } from "@/components/legal/cookie-consent";

type FooterLink = { label: string; href: string; external?: boolean };

/** One class for every footer link, so the hit area and the focus ring cannot
 *  drift between the three columns and the legal row. */
const FOOTER_LINK =
  "u-focus u-ui -mx-1 inline-block rounded-nested px-1 py-0.5 text-ink-2 transition-colors duration-hover ease-standard hover:text-ink-1";

export function Footer() {
  // Read at render, not at module load: the year must never freeze into the
  // bundle, and the contact address is whatever this deployment configured.
  const year = new Date().getFullYear();
  const brand = platformName();
  const { support } = platformContacts();
  const t = useTranslations("footer");
  const isAr = useLocale() === "ar";
  const { crNumber, vatNumber } = companyRegistration();

  /*
   * Every entry below is a DISTINCT destination, and every label now comes out
   * of the message tree. The whole footer used to be English literals — three
   * column headings, sixteen links, the tagline, the help band and the legal
   * row — which is the defect that shipped last round, sitting on every page of
   * a storefront that ships Arabic.
   *
   * Five of the links this column set used to carry were duplicates wearing a
   * second label — "New arrivals" pointed at /products?sort=newest, which is the
   * catalogue's default ordering and therefore byte-for-byte the "All products"
   * page; "B2B catalog" was /products a third time; and "Help center" and
   * "Contact us" were both /support alongside "Support" itself. A footer padded
   * to a pleasing shape with links that go where the link above them already
   * went is the same failure as an invented statistic: the page is claiming more
   * surface than the product has. Their slots are taken by pages that exist and
   * are genuinely somewhere else.
   */
  const columns: { title: string; links: FooterLink[] }[] = [
    {
      title: t("shop"),
      links: [
        { label: t("allProducts"), href: "/products" },
        { label: t("brands"), href: "/brands" },
        { label: t("wishlist"), href: "/wishlist" },
        { label: t("trackOrder"), href: "/account/orders" },
        // The account sits with the buyer's own things — orders and the
        // wishlist — rather than under "Company" beside About and Contact,
        // which are facts about the platform, not doors into an account.
        { label: t("myAccount"), href: "/account" },
      ],
    },
    {
      title: t("forBusiness"),
      links: [
        { label: t("b2bPortal"), href: "/b2b" },
        { label: t("requestQuote"), href: "/quotes/new" },
        { label: t("sourcingGuides"), href: "/guides" },
        { label: t("quotes"), href: "/b2b/quotes" },
        // Seller sign-up is in the seller portal. This app's /register creates a
        // buyer account, which is where suppliers used to be sent. When this
        // environment does not know the seller portal's origin there is no
        // correct target, so the link is omitted rather than pointed at a guess.
        ...(SELLER_REGISTER_URL ? [{ label: t("becomeSeller"), href: SELLER_REGISTER_URL, external: true }] : []),
      ],
    },
    {
      // WHAT CAME OUT OF HERE, and why it was wrong to put it here.
      //
      // A "Help" column of five links sat beside a "Support" link, which is a
      // help centre and a list of help links — the same choice offered twice,
      // and exactly the duplicate LAW G says to find before counting options.
      // It also listed "Returns & refunds" directly above "Returns": the policy
      // and the account page where a return is raised, two entries a shopper
      // reads as one thing and has to guess between. That was mine and it was
      // indefensible in a footer.
      //
      // Delivery, returns, warranty and system status now live on /support,
      // which is the help centre and where someone with a question already
      // goes. Nothing was deleted — LAW G's grouping, not its forbidden fourth
      // option. /returns stays reachable from the returns policy and from the
      // account area, which is where a signed-in buyer raises one.
      //
      // System status in particular does not belong in storefront chrome beside
      // About and Contact. It is a real page and it works; it is also an
      // engineering readout, and putting it on every page of a shop advertises
      // that the shop breaks.
      //
      // "Sign in" came out too. The footer never reads the session (it renders
      // under server and client pages alike), so it offered "Sign in" to a
      // buyer who was already signed in, on every page, while the header
      // beside it said "Sign out".
      // For a visitor with no session it was also a duplicate: "My account"
      // already answers with the sign-in page and a callbackUrl back to
      // /account. The header's account menu and the phone sheet own the
      // session control, because they are the chrome that knows the session.
      title: t("company"),
      links: [
        { label: t("about"), href: "/about" },
        { label: t("contact"), href: "/contact" },
        { label: t("support"), href: "/support" },
      ],
    },
  ];

  return (
    // print:hidden — a buyer printing a product or a policy page into a
    // procurement file wants the page, not four columns of links and a help
    // band. The help band is part of this element, so it goes with it.
    <footer className="border-t border-border print:hidden">
      {/*
        This band used to hold a newsletter form. There is no subscriber model
        and no handler behind it, so "Subscribe" accepted an address and did
        nothing with it. The band now points at the two things a visitor can
        actually do from here: open a support ticket, or request a quote.

        It is a rung-1 well with rung-3 buttons raised on top of it, which is
        LAW A stated literally: the band is context, the buttons are the
        actions. It carries the brass rule and NOT the ledger ruling: this band
        is dense small copy, and the one place ruling must never end up is under
        a paragraph.
      */}
      <FieldWell as="div" className="rounded-none border-x-0 border-t-0">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-5 px-4 py-10 sm:flex-row sm:items-center">
          <div>
            <span className="u-drawn mb-4 w-14" data-on="true" aria-hidden="true" />
            <h2 className="u-h3 text-ink-1">{t("helpTitle")}</h2>
            <p className="u-body mt-1 max-w-desc text-ink-2">{t("helpBody")}</p>
          </div>
          <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto sm:flex-row">
            <Button asChild variant="secondary" size="md">
              <Link href="/support">
                <LifeBuoy aria-hidden="true" className="h-4 w-4" /> {t("helpCenter")}
              </Link>
            </Button>
            <Button asChild variant="primary" size="md">
              <Link href="/quotes/new">
                <FileText aria-hidden="true" className="h-4 w-4" /> {t("requestQuote")}
                <ArrowRight aria-hidden="true" className="h-4 w-4 rtl:rotate-180" />
              </Link>
            </Button>
          </div>
        </div>
      </FieldWell>

      <div className="mx-auto grid max-w-7xl grid-cols-2 gap-x-8 gap-y-10 px-4 py-12 lg:grid-cols-5">
        <div className="col-span-2">
          <Link href="/" aria-label={brand} className="u-focus inline-flex items-center gap-2.5 rounded-nested">
            {/*
              The same mark the header draws, standing still. `animated` is not
              passed on purpose: an entrance animation below the fold is one
              nobody sees, and a second hopping mark competes with the first for
              the attention the first exists to get.
            */}
            <BrandLockup name={brand} size={32} />
          </Link>
          <p className="u-body mt-4 max-w-desc text-ink-2">{t("tagline")}</p>
          {/*
            The support address is configuration, not copy. An environment
            without one shows no address rather than a mailbox nobody reads;
            the help centre link above still reaches a ticket queue.
          */}
          {support && (
            <p className="mt-5 flex items-center gap-2">
              <Mail aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-ink-3" />
              <a href={`mailto:${support}`} aria-label={t("supportEmailAria", { address: support })} className={FOOTER_LINK}>
                {support}
              </a>
            </p>
          )}
        </div>

        {columns.map((col) => (
          <nav key={col.title} aria-label={col.title}>
            <Eyebrow as="h2" className="mb-3">
              {col.title}
            </Eyebrow>
            <ul className="space-y-1.5">
              {col.links.map(({ label, href, external }) => (
                <li key={label}>
                  {external ? (
                    <a href={href} className={FOOTER_LINK}>
                      {label}
                    </a>
                  ) : (
                    <Link href={href} className={FOOTER_LINK}>
                      {label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>

      {/*
        Bottom. The social icons that used to sit here all linked to "/" —
        four buttons that looked like profiles and went nowhere. There are no
        configured social accounts, so the row holds only the legal links.
      */}
      <Divider tone="border" />
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 py-5 sm:flex-row">
        {/* The year is passed as a STRING on purpose. Handed a number, ICU
            formats it for the locale and 2026 renders as "2,026". */}
        <div className="u-meta flex flex-col items-center gap-1 text-ink-3 sm:items-start">
          <p>{t("rights", { year: String(year), brand })}</p>
          {crNumber && <p>{t("crNumber", { number: crNumber })}</p>}
          {vatNumber && <p>{t("vatNumber", { number: vatNumber })}</p>}
        </div>
        <nav aria-label={t("legal")} className="flex flex-wrap justify-center gap-2 sm:justify-end">
          <Link href="/privacy" className={FOOTER_LINK}>
            {t("privacy")}
          </Link>
          <Link href="/terms" className={FOOTER_LINK}>
            {t("terms")}
          </Link>
          <Link href="/cookies" className={FOOTER_LINK}>
            {t("cookies")}
          </Link>
          <Link href="/returns-policy" className={FOOTER_LINK}>
            {t("returnsPolicy")}
          </Link>
          <Link href="/accessibility" className={FOOTER_LINK}>
            {t("accessibility")}
          </Link>
          <CookieSettingsButton isAr={isAr} className={FOOTER_LINK} />
        </nav>
      </div>
    </footer>
  );
}
