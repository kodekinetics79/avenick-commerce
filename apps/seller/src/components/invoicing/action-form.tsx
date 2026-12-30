"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ZatcaActionForm, type ActionFormProps } from "@avenick/ui/invoicing/action-form";

/** The shared invoicing form, refreshing this portal's router and failing in its words. */
export function ActionForm(props: ActionFormProps) {
  const router = useRouter();
  const t = useTranslations("sellerInvoicing");
  return <ZatcaActionForm {...props} failedText={t("errors.failed")} onDone={() => router.refresh()} />;
}
