/**
 * Which recorded words are shown to a person as they are.
 *
 * @see src/server/app/plain.ts
 */
import { describe, it, expect } from "vitest";
import { isPlain, listed, namesHowTo } from "../../../../src/server/app/plain.js";

describe("namesHowTo", () => {
  it.each([
    "the tree held changes from before the run (--allow-dirty)",
    "pass -m to it",
    "use `-m` for that",
    "`ndx work` starts it again",
    "it needs `git push` first",
    "it needs `CI=1 pnpm test` first",
    "run npm test first",
    "Run `vitest` again",
    "git push was never made",
    "npx vite is missing",
    "pnpm typecheck already fails on this file",
    "yarn lint reports the same error",
    "node scripts/build.mjs makes it again",
    "sourcevision analyze has to be done first",
    "ndx work does it",
    "it needs `terraform apply` first",
    "`./gradlew test` fails",
    "an odd mark `git push origin",
    "/Users/ann/shop/a.ts is gone",
    "see `/etc/hosts`",
    "it is in ~/.ndx/auth.token",
    "it is in C:\\shop",
    "it is in C:\\\\shop",
    "it is in \\\\server\\share",
    "it is in $HOME/shop",
  ])("is true for %s", (text) => {
    expect(namesHowTo(text)).toBe(true);
  });

  it.each([
    "In product.ts, a well-known ability",
    "A git call that times out",
    "packages/web/src/a.ts now returns",
    "from 0 - 1",
    "and/or",
    "its `save` node and `saved-by` edge",
    "`node` is the wrong name, so make sure it goes",
    "It has a closing </b> and 1/2 of the rest",
    "a failed first rev-parse no longer yields an empty list",
    "an npm package and the pnpm registry",
    "`readLog()` and `const a = 1` stay",
    "n-dx keeps it",
  ])("is false for %s", (text) => {
    expect(namesHowTo(text)).toBe(false);
  });
});

describe("isPlain", () => {
  it("refuses n-dx's own words and money, and keeps the rest", () => {
    expect(["Zone web is fragile", "It is in another worktree", "It cost $4.20", "run npm test"].map(isPlain)).toEqual([false, false, false, false]);
    expect(isPlain("Takes a customer's order.")).toBe(true);
  });
});

it("lists a few names and counts the rest", () => {
  expect([[], ["a"], ["a", "b"], ["a", "b", "c", "d", "e"]].map((names) => listed(names))).toEqual(["", "a", "a and b", "a, b, c and 2 more"]);
});
