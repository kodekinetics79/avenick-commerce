/** The few form controls the invoicing pages repeat, on the shared primitives. */
import type * as React from "react";
import { Input } from "../input";
import { Textarea } from "../textarea";

type InputProps = React.ComponentProps<typeof Input>;

/** A labelled text input whose value is the saved one. */
export function TextField({ name, value, ...props }: Omit<InputProps, "value" | "defaultValue"> & { name: string; value?: string | null }) {
  return <Input id={name} name={name} defaultValue={value ?? ""} {...props} />;
}

export function SelectField({ name, label, value, options }: { name: string; label: string; value: string; options: [value: string, label: string][] }) {
  return (
    <label className="u-ui block font-medium text-ink-1">
      <span className="mb-1.5 block">{label}</span>
      <select name={name} defaultValue={value} className="u-focus min-h-10 w-full rounded-nested border border-input bg-surface-1 px-3 font-normal text-ink-1">
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

export function AreaField({ name, label, value, maxLength }: { name: string; label: string; value?: string | null; maxLength?: number }) {
  return (
    <label className="u-ui block font-medium text-ink-1">
      <span className="mb-1.5 block">{label}</span>
      <Textarea name={name} defaultValue={value ?? ""} maxLength={maxLength} dir="auto" className="rounded-nested font-normal" />
    </label>
  );
}

export function CheckField({ name, children, checked, required }: { name?: string; children: React.ReactNode; checked?: boolean; required?: boolean }) {
  return (
    <label className="u-ui flex min-h-11 items-center gap-2 text-ink-2">
      <input type="checkbox" name={name} defaultChecked={checked} required={required} className="u-focus h-4 w-4 shrink-0" />
      <span>{children}</span>
    </label>
  );
}
