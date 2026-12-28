// @vitest-environment jsdom
import * as React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ValidatedForm, type ValidatedFormState } from "../validated-form";
afterEach(cleanup);

it("admits one submission while pending and enables retry after a refusal", async () => {
  let finish!: (result: ValidatedFormState) => void;
  const action = vi.fn(() => new Promise<ValidatedFormState>((resolve) => { finish = resolve; }));
  const { container } = render(<ValidatedForm action={action}><input name="name" defaultValue="Site" /><button type="submit">Save</button></ValidatedForm>);
  const form = container.querySelector("form")!;
  fireEvent.submit(form);
  await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByRole("button").matches(":disabled")).toBe(true));
  fireEvent.submit(form);
  expect(action).toHaveBeenCalledTimes(1);
  await act(async () => { finish({ error: "Please retry" }); });
  expect(screen.getByRole("alert").textContent).toContain("Please retry");
  expect(screen.getByRole("button").matches(":disabled")).toBe(false);
  fireEvent.submit(form);
  await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
  await act(async () => { finish({ ok: true, message: "Saved" }); });
  expect(screen.getByRole("status").textContent).toContain("Saved");
});
