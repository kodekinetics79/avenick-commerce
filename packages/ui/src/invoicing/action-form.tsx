"use client";

import * as React from "react";
import { Button, type ButtonProps } from "../button";

export type ActionState = { ok?: string; error?: string };

export type ActionFormProps = {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  hidden?: Record<string, string>;
  submitLabel: string;
  variant?: ButtonProps["variant"];
  /** For a one-time code: nothing stays in the fields once it is sent. */
  clearOnSubmit?: boolean;
  className?: string;
  children?: React.ReactNode;
};

/**
 * One server action behind one button. The fields are the children, so they are
 * written on the server; only the submitting and the answer happen here. The
 * form keeps what was typed when an action is refused. Each portal wraps this
 * with its own router refresh and wording.
 */
export function ZatcaActionForm({
  action,
  hidden,
  submitLabel,
  variant = "primary",
  clearOnSubmit = false,
  className = "space-y-3",
  children,
  failedText,
  onDone,
}: ActionFormProps & { failedText: string; onDone: () => void }) {
  const [state, setState] = React.useState<ActionState>({});
  const [pending, startTransition] = React.useTransition();
  // Before this runs, the browser would submit the form itself and put the fields, a one-time code among
  // them, in the address. So the button waits for it, and the form posts if it is submitted anyway.
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    if (clearOnSubmit) form.reset();
    setState({});
    startTransition(async () => {
      try {
        setState(await action({}, data));
        onDone();
      } catch {
        setState({ error: failedText });
      }
    });
  }

  return (
    <form method="post" onSubmit={submit} className={className}>
      {Object.entries(hidden ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" variant={variant} loading={pending} disabled={!mounted}>
          {submitLabel}
        </Button>
        {state.error ? (
          <p role="alert" className="u-ui text-danger-ink">{state.error}</p>
        ) : state.ok ? (
          <p role="status" className="u-ui text-success-ink">{state.ok}</p>
        ) : null}
      </div>
    </form>
  );
}
