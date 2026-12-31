import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PLATFORM_SUPPLIER_KEY, getInvoiceView } from "@avenick/database";
import { InvoiceSheet } from "@avenick/ui";
import { PrintButton } from "@avenick/ui/invoicing";
import { platformName } from "@avenick/utils/portal-config";
import { requireAdminSession } from "@/lib/auth";
import { orNotFound } from "../load";

export async function generateMetadata() {
  const t = await getTranslations("adminZatca");
  return { title: t("invoice.metaTitle") };
}
export const dynamic = "force-dynamic";

/** The sheet and nothing else, so that what prints is what is shown. */
export default async function PlatformInvoicePrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ document?: string }>;
}) {
  await requireAdminSession();
  const [{ id }, { document }] = await Promise.all([params, searchParams]);
  const invoice = await orNotFound(
    getInvoiceView(id, { supplierKey: PLATFORM_SUPPLIER_KEY }, typeof document === "string" ? document : undefined),
  );
  const t = await getTranslations("adminZatca");

  return (
    <main className="space-y-4 p-4 print:space-y-0 print:p-0">
      <div className="flex flex-wrap items-center justify-center gap-3 print:hidden">
        <Link href={`/vat/zatca/invoices/${id}`} className="u-ui text-primary-ink underline-offset-4 hover:underline">
          {t("invoice.backToInvoice")}
        </Link>
        <PrintButton label={t("invoice.printButton")} />
      </div>
      <InvoiceSheet invoice={invoice} platformName={platformName()} />
    </main>
  );
}
