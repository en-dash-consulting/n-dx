// Registered for sleeps, runs every test, passes, and never sleeps.
// Expected to fail as a stale register entry.
import { expect, it } from "vitest";

it("no longer sleeps", () => {
  expect(1).toBe(1);
});
