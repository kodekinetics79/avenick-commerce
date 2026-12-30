import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getInvoiceDetail, getInvoiceView } from "@avenick/database";
import { InvoiceWorkbench } from "@avenick/ui/invoicing";
import { platformName } from "@avenick/utils/portal-config";
import type { ZatcaTranslator } from "@avenick/utils/zatca-text";
import { ActionForm } from "@/components/invoicing/action-form";
import { SellerLayout } from "@/components/layout/seller-layout";
import { requireSellerPermission } from "@/lib/auth";
import { checkAgainAction, correctAction, creditNoteAction, issueAction, retryCreditAction, sendAction, updateDraftAction } from "../actions";
import { orNotFound } from "./load";

export async function generateMetadata() {
  const t = await getTranslations("sellerInvoicing");
  return { title: t("invoice.metaTitle") };
}

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { seller, membership } = await requireSellerPermission("finance.view");
  const { id } = await params;
  const scope = { supplierKey: seller.id };
  const [view, detail] = await Promise.all([orNotFound(getInvoiceView(id, scope)), orNotFound(getInvoiceDetail(id, scope))]);
  const t = (await getTranslations("sellerInvoicing")) as unknown as ZatcaTranslator;

  // Shown to those who may act. Each action checks again on the server.
  const canManage = membership.permissions.includes("*") || membership.permissions.includes("settings.manage");

  return (
    <SellerLayout sellerName={seller.businessNameEn} tier={seller.tier} permissions={membership.permissions}>
      <InvoiceWorkbench
        id={id}
        view={view}
        detail={detail}
        canManage={canManage}
        platformName={platformName()}
        basePath="/invoices"
        xmlHref={(documentId) => `/api/invoices/${id}/xml?document=${documentId}`}
        t={t}
        Form={ActionForm}
        Link={Link}
        actions={{
          checkAgain: checkAgainAction,
          retryCredit: retryCreditAction,
          send: sendAction,
          updateDraft: updateDraftAction,
          issue: issueAction,
          creditNote: creditNoteAction,
          correct: correctAction,
        }}
      />
    </SellerLayout>
  );
}
