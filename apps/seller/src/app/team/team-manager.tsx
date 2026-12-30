"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, Input } from "@avenick/ui";
import {
  inviteStaffAction,
  removeStaffAction,
  restoreStaffAction,
  revokeInvitationAction,
  updateStaffPermissionsAction,
  type InviteActionResult,
  type TeamActionResult,
} from "./actions";
import { PERMISSION_GROUPS, permissionKey } from "./permission-groups";

type Requires = Record<string, string>;

/** Ticking a permission ticks what it needs; clearing one clears what needs it. */
function toggle(current: string[], permission: string, on: boolean, requires: Requires) {
  if (on) {
    const needed = requires[permission];
    return [...new Set([...current, permission, ...(needed ? [needed] : [])])];
  }
  return current.filter((p) => p !== permission && requires[p] !== permission);
}

function PermissionFields({ value, onChange, requires }: { value: string[]; onChange: (next: string[]) => void; requires: Requires }) {
  const t = useTranslations("sellerTeam");
  return (
    <fieldset className="space-y-3">
      <legend className="u-ui mb-2 font-medium text-ink-1">{t("permissionsLegend")}</legend>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {PERMISSION_GROUPS.map((group) => (
          <fieldset key={group.key} className="min-w-0 space-y-1">
            <legend className="u-meta mb-1 text-ink-3">{t(`groups.${group.key}`)}</legend>
            {group.permissions.map((permission) => (
              <label key={permission} className="u-ui flex min-h-6 items-start gap-2 text-ink-1">
                <input
                  type="checkbox"
                  name="permissions"
                  value={permission}
                  checked={value.includes(permission)}
                  onChange={(event) => onChange(toggle(value, permission, event.target.checked, requires))}
                  className="u-focus mt-0.5 h-4 w-4 shrink-0 accent-primary"
                />
                <span>{t(permissionKey(permission))}</span>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
    </fieldset>
  );
}

function useTeamAction() {
  const router = useRouter();
  const t = useTranslations("sellerTeam");
  const [error, setError] = React.useState("");
  const [pending, startTransition] = React.useTransition();

  function run(action: () => Promise<TeamActionResult>, onDone?: () => void) {
    setError("");
    startTransition(async () => {
      try {
        const result = await action();
        if (!result.ok) return setError(result.error);
        onDone?.();
        router.refresh();
      } catch {
        setError(t("errors.failed"));
      }
    });
  }

  return { error, pending, run };
}

export function InviteForm({ requires }: { requires: Requires }) {
  const t = useTranslations("sellerTeam");
  const router = useRouter();
  const [permissions, setPermissions] = React.useState<string[]>(["dashboard.view"]);
  const [result, setResult] = React.useState<InviteActionResult | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const formRef = React.useRef<HTMLFormElement>(null);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setResult(null);
    setCopied(false);
    startTransition(async () => {
      try {
        const next = await inviteStaffAction(data);
        setResult(next);
        if (next.ok) {
          formRef.current?.reset();
          router.refresh();
        }
      } catch {
        setResult({ ok: false, error: t("errors.failed") });
      }
    });
  }

  // Built in the browser so the link points at the origin the owner is using.
  const link = result?.ok ? `${window.location.origin}/invite?token=${result.token}` : "";

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-4">
      <form ref={formRef} onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input name="email" type="email" label={t("invite.email")} required maxLength={254} autoComplete="off" />
          <Input name="title" label={t("invite.jobTitle")} maxLength={80} autoComplete="off" />
        </div>
        <PermissionFields value={permissions} onChange={setPermissions} requires={requires} />
        {result && !result.ok && (
          <p role="alert" className="u-ui text-danger-ink">{result.error}</p>
        )}
        <Button type="submit" size="sm" loading={pending} disabled={permissions.length === 0}>
          {t("invite.submit")}
        </Button>
      </form>

      <div role="status">
        {result?.ok && (
          <div className="space-y-2 rounded-nested border border-hairline p-4">
            <p className="u-ui font-medium text-ink-1">
              {result.emailed ? t("invite.emailed", { email: result.email }) : t("invite.shareLink", { email: result.email })}
            </p>
            <Input label={t("invite.linkLabel")} value={link} readOnly dir="ltr" onFocus={(e) => e.target.select()} hint={t("invite.linkHint")} />
            <Button type="button" variant="secondary" size="sm" onClick={copy}>
              {copied ? t("invite.copied") : t("invite.copy")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

export function InvitationList({ invitations }: { invitations: { id: string; email: string; expires: string }[] }) {
  const t = useTranslations("sellerTeam");
  const { error, pending, run } = useTeamAction();
  if (!invitations.length) return <p className="u-ui text-ink-2">{t("pending.empty")}</p>;
  return (
    <div className="space-y-2">
      {error && <p role="alert" className="u-ui text-danger-ink">{error}</p>}
      <ul className="divide-y divide-hairline">
        {invitations.map((invitation) => (
          <li key={invitation.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="u-ui break-all font-medium text-ink-1">{invitation.email}</p>
              <p className="u-meta text-ink-3">{invitation.expires}</p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={pending}
              aria-label={t("pending.revokeFor", { email: invitation.email })}
              onClick={() => run(() => revokeInvitationAction(invitation.id))}
            >
              {t("pending.revoke")}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Member = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  title: string | null;
  permissions: string[];
  isActive: boolean;
};

function MemberRow({ member, requires }: { member: Member; requires: Requires }) {
  const t = useTranslations("sellerTeam");
  const [permissions, setPermissions] = React.useState(member.permissions);
  const [confirming, setConfirming] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const { error, pending, run } = useTeamAction();
  const name = `${member.firstName} ${member.lastName}`;

  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="u-ui break-words font-medium text-ink-1">
            {name} · {member.isActive ? t("members.active") : t("members.removed")}
          </p>
          <p className="u-meta break-all text-ink-3">{[member.email, member.title].filter(Boolean).join(" · ")}</p>
        </div>
        {!member.isActive ? (
          <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={() => run(() => restoreStaffAction(member.id))}>
            {t("members.restore")}
          </Button>
        ) : confirming ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="u-meta text-ink-2">{t("members.confirmRemove", { name })}</span>
            <Button type="button" variant="danger" size="sm" loading={pending} onClick={() => run(() => removeStaffAction(member.id), () => setConfirming(false))}>
              {t("members.remove")}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              {t("members.cancel")}
            </Button>
          </div>
        ) : (
          <Button type="button" variant="secondary" size="sm" aria-label={t("members.removeFor", { name })} onClick={() => setConfirming(true)}>
            {t("members.remove")}
          </Button>
        )}
      </div>
      {error && <p role="alert" className="u-ui text-danger-ink">{error}</p>}
      {member.isActive && (
        <details>
          <summary className="u-focus u-ui inline-flex min-h-6 cursor-pointer items-center rounded-nested text-primary-ink">
            {t("members.editFor", { name })}
          </summary>
          <form
            className="mt-3 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              setSaved(false);
              run(() => updateStaffPermissionsAction(member.id, permissions), () => setSaved(true));
            }}
          >
            <PermissionFields
              value={permissions}
              onChange={(next) => {
                setSaved(false);
                setPermissions(next);
              }}
              requires={requires}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" size="sm" loading={pending} disabled={permissions.length === 0}>
                {t("members.save")}
              </Button>
              <span role="status" className="u-ui text-success-ink">{saved ? t("members.saved") : ""}</span>
            </div>
          </form>
        </details>
      )}
    </li>
  );
}

export function MemberList({ members, requires }: { members: Member[]; requires: Requires }) {
  const t = useTranslations("sellerTeam");
  if (!members.length) return <p className="u-ui text-ink-2">{t("members.empty")}</p>;
  return (
    <ul className="divide-y divide-hairline">
      {members.map((member) => (
        <MemberRow key={member.id} member={member} requires={requires} />
      ))}
    </ul>
  );
}
