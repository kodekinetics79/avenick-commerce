import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getInvoiceView } from "@avenick/database";
import { InvoiceSheet } from "@avenick/ui";
import { platformName } from "@avenick/utils/portal-config";
import { PrintButton } from "@/components/invoicing/print-button";
import { requireSellerPermission } from "@/lib/auth";
import { orNotFound } from "../load";

export async function generateMetadata() {
  const t = await getTranslations("sellerInvoicing");
  return { title: t("invoice.metaTitle") };
}

/** The sheet and nothing else, so that what prints is what is shown. */
export default async function InvoicePrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ document?: string }>;
}) {
  const { seller } = await requireSellerPermission("finance.view");
  const [{ id }, { document }] = await Promise.all([params, searchParams]);
  const invoice = await orNotFound(getInvoiceView(id, { supplierKey: seller.id }, typeof document === "string" ? document : undefined));
  const t = await getTranslations("sellerInvoicing");

  return (
    <main className="space-y-4 p-4 print:space-y-0 print:p-0">
      <div className="flex flex-wrap items-center justify-center gap-3 print:hidden">
        <Link href={`/invoices/${id}`} className="u-ui text-primary-ink underline-offset-4 hover:underline">
          {t("invoice.backToInvoice")}
        </Link>
        <PrintButton label={t("invoice.printButton")} />
      </div>
      <InvoiceSheet invoice={invoice} platformName={platformName()} />
    </main>
  );
}
