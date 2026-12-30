// Unregistered: awaits a 1 ms real sleep. Expected to fail naming the rule.
import { it } from "vitest";

it("waits on a real timer", async () => {
  await new Promise((resolve) => setTimeout(resolve, 1));
});
