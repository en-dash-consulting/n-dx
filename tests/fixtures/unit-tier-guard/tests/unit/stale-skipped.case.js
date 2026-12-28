// Registered for sleeps; the test that would sleep is skipped here, as on a
// system it does not run on. Expected to pass: a skip proves nothing stale.
import { expect, it } from "vitest";

it("runs", () => {
  expect(1).toBe(1);
});

it.skip("sleeps on another system", async () => {
  await new Promise((resolve) => setTimeout(resolve, 1));
});
