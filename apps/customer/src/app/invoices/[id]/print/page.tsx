import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ZatcaError, getInvoiceView } from "@avenick/database";
import { InvoiceSheet } from "@avenick/ui";
import { platformName } from "@avenick/utils/portal-config";
import { invoiceBuyer } from "@/lib/invoice-buyer";
import { PrintButton } from "./print-button";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("einvoicing");
  return { title: t("pageTitle"), robots: { index: false, follow: false } };
}

/** One document the buyer may have, on a page that prints as the sheet alone. */
export default async function InvoicePrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ document?: string | string[] }>;
}) {
  const [{ id }, { document }] = await Promise.all([params, searchParams]);
  const buyer = await invoiceBuyer();
  if (!buyer) notFound();
  const invoice = await getInvoiceView(id, { buyer }, typeof document === "string" ? document : undefined).catch((error) => {
    if (error instanceof ZatcaError && error.code === "NOT_FOUND") notFound();
    throw error;
  });
  const t = await getTranslations("einvoicing");

  return (
    <main className="min-h-screen space-y-4 p-4 print:min-h-0 print:space-y-0 print:p-0">
      <div className="mx-auto flex max-w-[210mm] flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/orders/${invoice.orderId}`} className="u-focus u-ui rounded-nested text-primary-ink hover:underline">
          {t("backToOrder")}
        </Link>
        <div className="flex items-center gap-4">
          <a
            href={`/api/invoices/${invoice.id}/xml?document=${invoice.documentId}`}
            className="u-focus u-ui rounded-nested text-primary-ink hover:underline"
          >
            {t("xml")}
          </a>
          <PrintButton label={t("print")} />
        </div>
      </div>
      <div className="overflow-x-auto print:overflow-visible">
        <InvoiceSheet invoice={invoice} platformName={platformName()} />
      </div>
    </main>
  );
}
