import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PLATFORM_SUPPLIER_KEY, getInvoiceDetail, getInvoiceView } from "@avenick/database";
import { InvoiceWorkbench } from "@avenick/ui/invoicing";
import { platformName } from "@avenick/utils/portal-config";
import type { ZatcaTranslator } from "@avenick/utils/zatca-text";
import { AdminLayout } from "@/components/layout/admin-layout";
import { requireAdminSession } from "@/lib/auth";
import { ActionForm } from "../../action-form";
import { checkAgainAction, correctAction, creditNoteAction, issueAction, retryCreditAction, sendAction, updateDraftAction } from "../actions";
import { orNotFound } from "./load";

export async function generateMetadata() {
  const t = await getTranslations("adminZatca");
  return { title: t("invoice.metaTitle") };
}
export const dynamic = "force-dynamic";

/** One of the platform's invoices: edit, issue, correct and credit it. */
export default async function PlatformInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminSession();
  const { id } = await params;
  // The platform's key only: a seller's invoice is not found here.
  const scope = { supplierKey: PLATFORM_SUPPLIER_KEY };
  const [view, detail] = await Promise.all([orNotFound(getInvoiceView(id, scope)), orNotFound(getInvoiceDetail(id, scope))]);
  const t = (await getTranslations("adminZatca")) as unknown as ZatcaTranslator;

  return (
    <AdminLayout>
      <InvoiceWorkbench
        id={id}
        view={view}
        detail={detail}
        canManage
        platformName={platformName()}
        basePath="/vat/zatca/invoices"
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
    </AdminLayout>
  );
}
