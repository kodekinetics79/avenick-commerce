import { expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "ar" }) }) }));
import { actionT } from "../action-i18n";

it("reads the asynchronous Next cookies API before translating a server action", async () => {
  const t = await actionT();
  expect(t("act.list.needName")).toBe("أعطِ القائمة اسمًا.");
});
