// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmSubmitButton } from "../confirm-submit-button";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderForm(onSubmit: () => void) {
  render(
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <ConfirmSubmitButton confirmation="Delete this item?">
        Delete
      </ConfirmSubmitButton>
    </form>,
  );
  return screen.getByRole("button", { name: "Delete" });
}

describe("ConfirmSubmitButton", () => {
  it("cancels the irreversible submit and preserves focus", async () => {
    const submit = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const button = renderForm(submit);
    button.focus();

    await userEvent.click(button);

    expect(confirm).toHaveBeenCalledWith("Delete this item?");
    expect(submit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);
  });

  it("submits only after explicit confirmation, including keyboard activation", () => {
    const submit = vi.fn();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const button = renderForm(submit);

    button.focus();
    fireEvent.keyDown(button, { key: "Enter", code: "Enter" });
    fireEvent.click(button);

    expect(submit).toHaveBeenCalledOnce();
  });
});
