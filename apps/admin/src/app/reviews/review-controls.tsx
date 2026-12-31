"use client";

import { useActionState, useId } from "react";
import { useTranslations } from "next-intl";
import { Button, Field, Textarea } from "@avenick/ui";
import { hideReviewAction, restoreReviewAction, type ModerationState } from "./actions";

/** Hide (with a reason) or restore one review. `subject` names the row for screen readers. */
export function ReviewControls({ reviewId, hidden, subject }: { reviewId: string; hidden: boolean; subject: string }) {
  const t = useTranslations("adminReviewModeration");
  const reasonId = useId();
  const [hideState, hide, hiding] = useActionState<ModerationState, FormData>(hideReviewAction.bind(null, reviewId), {});
  const [restoreState, restore, restoring] = useActionState<ModerationState>(restoreReviewAction.bind(null, reviewId), {});
  const error = hidden ? restoreState.error : hideState.error;
  const message = error ? t(`errors.${error}`) : undefined;

  if (hidden) {
    return (
      <form action={restore} className="space-y-1">
        <Button type="submit" variant="secondary" size="sm" loading={restoring} disabled={restoring}>
          {t("restore")}
          <span className="sr-only"> {subject}</span>
        </Button>
        <p role="alert" className="u-meta text-danger-ink">{message}</p>
      </form>
    );
  }

  return (
    <form action={hide} className="space-y-2">
      <Field label={t("reasonLabel")} htmlFor={reasonId} error={message} hint={t("reasonHint")} required>
        <Textarea id={reasonId} name="reason" rows={2} maxLength={500} required aria-invalid={message ? true : undefined} />
      </Field>
      <Button type="submit" variant="danger" size="sm" loading={hiding} disabled={hiding}>
        {t("hide")}
        <span className="sr-only"> {subject}</span>
      </Button>
    </form>
  );
}
