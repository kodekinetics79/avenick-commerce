import type * as React from "react";
import type { InvoiceViewParty } from "@avenick/utils/invoice-view";
import type { ZatcaTranslator } from "@avenick/utils/zatca-text";
import type { ActionFormProps } from "./action-form";
import { AreaField, SelectField, TextField } from "./fields";

const ID_SCHEMES = ["CRN", "MOM", "MLS", "SAG", "OTH", "700", "NAT", "TIN", "IQA", "PAS", "GCC"];

export type InvoiceDraft = {
  supplyDate: string | null;
  purchaseOrderRef: string | null;
  paymentTerms: string | null;
  notes: string | null;
  buyerDetails: {
    name: string;
    vatNumber?: string;
    id?: { scheme: string; value: string };
    address?: {
      street?: string;
      additionalStreet?: string;
      buildingNumber?: string;
      plotIdentification?: string;
      district?: string;
      city?: string;
      postalZone?: string;
      region?: string;
      countryCode?: string;
    };
  } | null;
};

/** What a draft lets its supplier change. Money and quantities come from the order. */
export function InvoiceDraftForm({
  taxInvoiceId,
  draft,
  buyer,
  t,
  Form,
  action,
}: {
  taxInvoiceId: string;
  draft: InvoiceDraft;
  buyer: InvoiceViewParty | null;
  t: ZatcaTranslator;
  Form: React.ComponentType<ActionFormProps>;
  action: ActionFormProps["action"];
}) {
  // Saved corrections first, then what the account says and the preview shows.
  const saved = draft.buyerDetails;
  const address = saved ? saved.address : buyer?.address;
  const id = saved ? saved.id : buyer?.id;
  const shown: Record<string, string> = {
    name: saved?.name ?? buyer?.nameAr ?? buyer?.nameEn ?? "",
    vatNumber: (saved ? saved.vatNumber : buyer?.vatNumber) ?? "",
    idScheme: id?.scheme ?? "CRN",
    idValue: id?.value ?? "",
    street: address?.street ?? "",
    additionalStreet: address?.additionalStreet ?? "",
    buildingNumber: address?.buildingNumber ?? "",
    plotIdentification: address?.plotIdentification ?? "",
    district: address?.district ?? "",
    city: address?.city ?? "",
    postalZone: address?.postalZone ?? "",
    region: address?.region ?? "",
    countryCode: address?.countryCode ?? "SA",
  };
  const input = (name: string, label: string) => (
    <TextField name={`buyer.${name}`} label={t(`invoice.${label}`)} value={shown[name]} maxLength={127} dir="auto" />
  );

  return (
    <Form
      action={action}
      hidden={{ taxInvoiceId, buyerBefore: JSON.stringify(Object.fromEntries(Object.entries(shown).map(([name, value]) => [`buyer.${name}`, value]))) }}
      submitLabel={t("invoice.saveDraft")}
      variant="secondary"
      className="space-y-4"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <TextField type="date" name="supplyDate" label={t("invoice.supplyDate")} hint={t("invoice.supplyDateHint")} value={draft.supplyDate} />
        <TextField name="purchaseOrderRef" label={t("invoice.purchaseOrderRef")} value={draft.purchaseOrderRef} maxLength={127} />
        <AreaField name="paymentTerms" label={t("invoice.paymentTerms")} value={draft.paymentTerms} maxLength={1000} />
        <AreaField name="notes" label={t("invoice.notes")} value={draft.notes} maxLength={1000} />
      </div>
      <fieldset className="space-y-3">
        <legend className="u-ui font-semibold text-ink-1">{t("invoice.buyerTitle")}</legend>
        <p className="u-meta text-ink-3">{t("invoice.buyerHint")}</p>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {input("name", "buyerName")}
          {input("vatNumber", "buyerVatNumber")}
          <SelectField name="buyer.idScheme" label={t("invoice.buyerIdScheme")} value={shown.idScheme!} options={ID_SCHEMES.map((scheme) => [scheme, scheme])} />
          {input("idValue", "buyerIdValue")}
          {input("street", "street")}
          {input("additionalStreet", "additionalStreet")}
          {input("buildingNumber", "buildingNumber")}
          {input("plotIdentification", "plotIdentification")}
          {input("district", "district")}
          {input("city", "city")}
          {input("postalZone", "postalZone")}
          {input("region", "region")}
          {input("countryCode", "countryCode")}
        </div>
      </fieldset>
    </Form>
  );
}
