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

/** Says a removal happened. A no-op outside StaffRemovalNotice. */
const AnnounceRemoval = React.createContext<(message: string) => void>(() => {});

/**
 * Holds the removal confirmation above the list: the refresh that follows takes
 * the Remove button away, and sometimes the whole row, so the message and the
 * keyboard focus have to live somewhere that stays.
 */
export function StaffRemovalNotice({ children }: { children: React.ReactNode }) {
  // An object, so a second removal with the same words still takes focus.
  const [notice, setNotice] = React.useState({ message: "" });
  const status = React.useRef<HTMLParagraphElement>(null);
  const announce = React.useCallback((message: string) => setNotice({ message }), []);
  React.useEffect(() => {
    if (notice.message) status.current?.focus();
  }, [notice]);

  return (
    <AnnounceRemoval.Provider value={announce}>
      {/* Always mounted, so a screen reader is already listening to it. */}
      <p ref={status} role="status" tabIndex={-1} className="u-focus u-ui mt-3 text-success-ink empty:mt-0">{notice.message}</p>
      {children}
    </AnnounceRemoval.Provider>
  );
}

export function RemoveStaffButton({ membershipId, name }: { membershipId: string; name: string }) {
  const t = useTranslations("sellerRelations");
  const announce = React.useContext(AnnounceRemoval);
  const [confirming, setConfirming] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const returnFocus = React.useRef(false);
  const promptId = React.useId();

  // The question takes focus when it opens, not its confirm button: an Enter
  // meant for the first click must not remove anyone.
  React.useEffect(() => {
    if (confirming) panel.current?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      trigger.current?.focus();
    }
  }, [confirming]);

  function close() {
    returnFocus.current = true;
    setConfirming(false);
  }

  function remove() {
    const data = new FormData();
    data.set("membershipId", membershipId);
    startTransition(async () => {
      let result: StaffActionState;
      try {
        result = await removeStaffAction({}, data);
      } catch {
        result = { error: t("team.errors.failed") };
      }
      if (result.ok && result.message) {
        announce(result.message);
        setConfirming(false);
      } else {
        setError(result.error ?? t("team.errors.failed"));
        close();
      }
    });
  }

  if (confirming) {
    return (
      <div ref={panel} role="group" tabIndex={-1} aria-labelledby={promptId} className="u-focus max-w-xs space-y-2">
        <p id={promptId} className="u-meta text-ink-1">{t("team.confirmRemove", { name })}</p>
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={close}>{t("team.cancel")}</Button>
          <Button type="button" variant="danger" size="sm" loading={pending} onClick={remove}>{t("team.confirmRemoval")}</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <StatusLine state={{ error: error ?? undefined }} />
      <Button
        ref={trigger}
        type="button"
        variant="outline"
        size="sm"
        aria-label={t("team.removeNamed", { name })}
        onClick={() => {
          setError(null);
          setConfirming(true);
        }}
      >
        {t("team.remove")}
      </Button>
    </div>
  );
}
