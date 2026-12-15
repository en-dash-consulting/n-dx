// Unregistered: a time limit that runs out, cancelled by the file's own
// afterEach. Cancelled before the test is judged, so it is no sleep. Expected
// to pass.
import { afterEach, expect, it } from "vitest";

let limit;

afterEach(() => {
  clearTimeout(limit);
});

it("waits out a limit it cancels afterwards", async () => {
  const ranOut = new Promise((_, reject) => {
    limit = setTimeout(reject, 1);
  });
  await expect(ranOut).rejects.toBeUndefined();
});
