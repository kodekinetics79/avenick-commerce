"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Button, Input } from "@avenick/ui";
import { inviteStaffAction, removeStaffAction, type StaffActionState } from "./actions";

function StatusLine({ state }: { state: StaffActionState }) {
  if (state.error) return <p role="alert" className="u-ui text-danger-ink">{state.error}</p>;
  if (state.message) return <p role="status" className="u-ui text-success-ink">{state.message}</p>;
  return null;
}

export function InviteStaffForm({ permissions }: { permissions: string[] }) {
  const t = useTranslations("sellerRelations");
  const [state, setState] = React.useState<StaffActionState>({});
  const [pending, startTransition] = React.useTransition();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setState({});
    startTransition(async () => {
      try {
        const result = await inviteStaffAction({}, data);
        setState(result);
        if (result.ok) form.reset();
      } catch {
        setState({ error: t("team.errors.failed") });
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Input name="firstName" label={t("team.firstName")} required maxLength={100} />
        <Input name="lastName" label={t("team.lastName")} required maxLength={100} />
        <Input name="email" type="email" label={t("team.email")} required maxLength={254} dir="ltr" />
        <Input name="title" label={t("team.jobTitle")} maxLength={100} />
      </div>
      <fieldset>
        <legend className="u-ui font-medium text-ink-1">{t("team.permissions")}</legend>
        <p className="u-meta mt-1 text-ink-3">{t("team.permissionsHint")}</p>
        <div className="mt-2 grid grid-cols-1 gap-x-4 sm:grid-cols-2">
          {permissions.map((permission) => (
            <label key={permission} className="u-ui flex min-h-11 items-center gap-2 text-ink-2">
              {/* The portal lands on the dashboard, so it starts selected. */}
              <input type="checkbox" name="permissions" value={permission} defaultChecked={permission === "dashboard.view"} className="u-focus h-4 w-4" />
              <span>{t(`team.permission.${permission}`)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <StatusLine state={state} />
        <Button type="submit" loading={pending} size="sm">{t("team.send")}</Button>
      </div>
    </form>
  );
}

export function RemoveStaffButton({ membershipId, name }: { membershipId: string; name: string }) {
  const t = useTranslations("sellerRelations");
  const [state, setState] = React.useState<StaffActionState>({});
  const [pending, startTransition] = React.useTransition();

  function remove() {
    const data = new FormData();
    data.set("membershipId", membershipId);
    startTransition(async () => {
      try {
        setState(await removeStaffAction({}, data));
      } catch {
        setState({ error: t("team.errors.failed") });
      }
    });
  }

  return (
    <div className="flex items-center gap-2">
      <StatusLine state={state} />
      <Button type="button" variant="outline" size="sm" loading={pending} onClick={remove} aria-label={t("team.removeNamed", { name })}>
        {t("team.remove")}
      </Button>
    </div>
  );
}
