/**
 * Which recorded words are shown to a person as they are.
 *
 * @see src/server/app/plain.ts
 */
import { describe, it, expect } from "vitest";
import { isPlain, listed, namesHowTo, readsAsProse } from "../../../../src/server/app/plain.js";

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
  ])("is false for %s", (text) => {
    expect(namesHowTo(text)).toBe(false);
  });
});

describe("readsAsProse", () => {
  it.each([
    "pnpm typecheck already fails on this file",
    "Yarn lint reports the same error",
    "node scripts/build.mjs makes it again",
    "sourcevision analyze has to be done first",
    "It needs ndx work first",
    "It needs `terraform apply` first",
    "It needs terraform apply first",
    "terraform apply has to be done first",
    "`./gradlew test` fails",
    "`./deploy.sh` is missing",
    "`scripts/deploy.sh prod` is missing",
    "`rake db:migrate VERSION=3` is needed",
    "It needs bun run build and deno task dev",
    "You can run frobnicate deploy",
    "Type make install",
    "It was built && tested",
    "In packages/web/src/a.ts it is right",
    "It is in packages/web",
    "`app/[id]/page.tsx` is right",
    "All of src/*.ts and src/.env",
    "It is in src\\server\\app.ts",
    "DEBUG=1 node server.js",
    "Use node build.mjs to make it again first",
    "Fixed by calling python manage.py migrate first",
    "Use make build instead",
    "Use claude login to sign in again",
    "Restart it with systemctl restart nginx",
    "It is in src/a.ts",
    "A git call that times out",
    "An odd mark ` in it",
    "The tree held changes from before the run (--allow-dirty)",
    "It is in ~/.ndx/auth.token",
    "",
  ])("is false for %s", (text) => {
    expect(readsAsProse(text)).toBe(false);
  });

  it.each([
    "In product.ts, a well-known ability",
    "Same problem as finding 1, fixed by the same change.",
    "finishLine now skips it, and `ending` takes 1/2 of it and/or more",
    "ago() now keeps counting in weeks",
    "`readLog` returns the stage, and a dead run sends its `quick.stage`.",
    "“Up next” says the plan can't be read",
    "The run ends, and a later run starts it again",
    "The bundle is smaller, so make sure it goes",
    "Claude reads it with node and Python, and 3 = 3",
    "the caller already checks it",
  ])("is true for %s", (text) => {
    expect(readsAsProse(text)).toBe(true);
  });
});

it("takes nothing for prose that is longer than a few sentences", () => {
  expect(["It is right. ".repeat(76), "It is right. ".repeat(77)].map(readsAsProse)).toEqual([true, false]);
});

describe("isPlain", () => {
  it("refuses n-dx's own words and money, and keeps the rest", () => {
    expect(["Zone web is fragile", "It is in another worktree", "It cost $4.20", "run npm test"].map(isPlain)).toEqual([false, false, false, false]);
    expect(["Takes a customer's order.", "Rex Core", "REX Store State", "Publishes the npm packages."].map(isPlain)).toEqual([true, true, true, true]);
  });
});

it("lists a few names and counts the rest", () => {
  expect([[], ["a"], ["a", "b"], ["a", "b", "c", "d", "e"]].map((names) => listed(names))).toEqual(["", "a", "a and b", "a, b, c and 2 more"]);
});
