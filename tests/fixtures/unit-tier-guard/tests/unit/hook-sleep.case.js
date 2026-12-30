// Unregistered: a beforeAll that sets a promise-settling timer and never
// cancels it. Judged at the end of the file. Expected to fail naming the rule.
import { beforeAll, expect, it } from "vitest";

beforeAll(() => {
  void new Promise((resolve) => {
    globalThis.__hookTimer = setTimeout(resolve, 1);
  });
});

it("runs", () => {
  expect(1).toBe(1);
});
