import type * as React from "react";
import type { ZatcaTranslator } from "@avenick/utils/zatca-text";
import type { ActionFormProps } from "./action-form";
import { AreaField, CheckField, SelectField, TextField } from "./fields";

const ID_SCHEMES = ["CRN", "MOM", "MLS", "SAG", "OTH", "700"];

type TextColumn =
  | "vatNumber" | "idNumber" | "legalNameEn" | "legalNameAr" | "streetEn" | "streetAr" | "buildingNumber"
  | "plotIdentification" | "additionalStreet" | "districtEn" | "districtAr" | "cityEn" | "cityAr" | "postalZone"
  | "region" | "businessCategory" | "branchName";

export type TaxProfileValues = Partial<Record<TextColumn | "idScheme" | "countryCode" | "paymentTerms" | "bankDetails" | "footerNote", string | null>> & {
  vatStatus?: string;
  residency?: string;
  thirdPartyAcceptedAt?: Date | null;
  autoIssueSimplified?: boolean;
};

/** A supplier's tax details and what is printed on its invoices. */
export function TaxProfileForm({
  profile,
  agreementDate,
  ownSupplier = false,
  t,
  Form,
  action,
}: {
  profile: TaxProfileValues | null;
  agreementDate: string | null;
  /** The platform itself: it signs its own invoices, so there is no agreement to give. */
  ownSupplier?: boolean;
  t: ZatcaTranslator;
  Form: React.ComponentType<ActionFormProps>;
  action: ActionFormProps["action"];
}) {
  const field = (name: TextColumn, extra: { hint?: string; dir?: "ltr" | "rtl"; maxLength?: number } = {}) => (
    <TextField name={name} label={t(`profile.${name}`)} value={profile?.[name]} maxLength={127} {...extra} />
  );
  const heading = (key: string) => <legend className="u-ui font-semibold text-ink-1">{t(`profile.${key}`)}</legend>;
  const grid = "grid grid-cols-1 gap-4 md:grid-cols-2";

  return (
    <Form action={action} submitLabel={t("profile.save")} className="space-y-6">
      <fieldset className="space-y-3">
        {heading("identity")}
        <div className={grid}>
          <SelectField
            name="vatStatus"
            label={t("profile.vatStatus")}
            value={profile?.vatStatus ?? "UNKNOWN"}
            options={[["UNKNOWN", t("profile.vatUnknown")], ["REGISTERED", t("profile.vatRegistered")], ["NOT_REGISTERED", t("profile.vatNotRegistered")]]}
          />
          <SelectField
            name="residency"
            label={t("profile.residency")}
            value={profile?.residency ?? "UNKNOWN"}
            options={[["UNKNOWN", t("profile.residencyUnknown")], ["KSA", t("profile.residencyKsa")], ["NON_RESIDENT", t("profile.residencyNonResident")]]}
          />
          {field("vatNumber", { hint: t("profile.vatNumberHint"), dir: "ltr", maxLength: 15 })}
          <div>
            <SelectField name="idScheme" label={t("profile.idScheme")} value={profile?.idScheme ?? "CRN"} options={ID_SCHEMES.map((scheme) => [scheme, scheme])} />
            <p className="u-meta mt-1 text-ink-3">{t("profile.idSchemeHint")}</p>
          </div>
          {field("idNumber", { dir: "ltr", maxLength: 15 })}
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        {heading("names")}
        <div className={grid}>
          {field("legalNameEn", { dir: "ltr", maxLength: 360 })}
          {field("legalNameAr", { dir: "rtl", maxLength: 180 })}
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        {heading("address")}
        <p className="u-meta text-ink-3">{t("profile.addressHint")}</p>
        <div className={grid}>
          {field("streetEn", { dir: "ltr" })}
          {field("streetAr", { dir: "rtl" })}
          {field("districtEn", { dir: "ltr" })}
          {field("districtAr", { dir: "rtl" })}
          {field("cityEn", { dir: "ltr" })}
          {field("cityAr", { dir: "rtl" })}
          {field("buildingNumber", { dir: "ltr", maxLength: 4 })}
          {field("plotIdentification", { dir: "ltr", maxLength: 4 })}
          {field("postalZone", { dir: "ltr", maxLength: 5 })}
          {field("additionalStreet")}
          {field("region")}
          <TextField name="countryCode" label={t("profile.countryCode")} value={profile?.countryCode ?? "SA"} dir="ltr" maxLength={2} />
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        {heading("business")}
        <div className={grid}>
          {field("businessCategory")}
          {field("branchName", { hint: t("profile.branchNameHint") })}
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        {heading("agreementTitle")}
        {ownSupplier ? null : (
          <>
            <CheckField name="thirdPartyAccepted" checked={!!profile?.thirdPartyAcceptedAt}>{t("profile.agreement")}</CheckField>
            <p className="u-meta text-ink-2">
              {agreementDate ? t("profile.agreementAccepted", { date: agreementDate }) : t("profile.agreementMissing")}
            </p>
          </>
        )}
        <CheckField name="autoIssueSimplified" checked={profile?.autoIssueSimplified ?? true}>{t("profile.autoIssue")}</CheckField>
        <p className="u-meta text-ink-3">{t("profile.autoIssueHint")}</p>
      </fieldset>

      <fieldset className="space-y-3">
        {heading("printed")}
        <AreaField name="paymentTerms" label={t("profile.paymentTerms")} value={profile?.paymentTerms} maxLength={1000} />
        <AreaField name="bankDetails" label={t("profile.bankDetails")} value={profile?.bankDetails} maxLength={1000} />
        <AreaField name="footerNote" label={t("profile.footerNote")} value={profile?.footerNote} maxLength={1000} />
      </fieldset>
    </Form>
  );
}
