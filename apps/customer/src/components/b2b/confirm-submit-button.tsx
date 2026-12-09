"use client";

import * as React from "react";
import { Button } from "@avenick/ui";

type Props = Omit<React.ComponentProps<typeof Button>, "type" | "onClick"> & {
  confirmation: string;
};

/**
 * A submit button for irreversible server actions.
 *
 * The native confirmation dialog is intentional here: it is keyboard-modal,
 * announced by assistive technology, and leaves focus on the initiating
 * control when cancelled. The server remains the authority for ownership and
 * deletion; this guard prevents an accidental pointer or keyboard activation.
 */
export function ConfirmSubmitButton({ confirmation, children, ...props }: Props) {
  return (
    <Button
      {...props}
      type="submit"
      onClick={(event) => {
        if (!window.confirm(confirmation)) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      {children}
    </Button>
  );
}
