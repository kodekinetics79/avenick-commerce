"use client";

import { Field } from "@avenick/ui";
import { SelectField } from "./controls";
import { useB2BT } from "./use-b2b-t";

export type DeliverySiteOption = { id: string; label: string; line1: string; city: string };

export function DeliverySiteSelect({
  id,
  sites,
  value,
  onChange,
  form,
}: {
  id: string;
  sites: DeliverySiteOption[];
  value?: string;
  onChange?: (value: string) => void;
  form?: string;
}) {
  const t = useB2BT();
  return (
    <Field label={t("po.deliverySite")} htmlFor={id}>
      <SelectField
        id={id}
        name="deliverySiteId"
        form={form}
        value={value}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined}
      >
        <option value="">{t("po.deliverySite.fallback")}</option>
        {sites.map((site) => (
          <option key={site.id} value={site.id}>
            {site.label} — {site.line1}, {site.city}
          </option>
        ))}
      </SelectField>
    </Field>
  );
}
