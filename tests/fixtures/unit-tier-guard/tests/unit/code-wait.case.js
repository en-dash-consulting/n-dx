// Registered for sleeps. Its own code writes a wait the run never reaches
// (as on a fast machine), so the row is not stale. Expected to pass.
import { expect, it } from "vitest";

const slow = false;

it("waits only on a slow run", async () => {
  if (slow) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(slow).toBe(false);
});
