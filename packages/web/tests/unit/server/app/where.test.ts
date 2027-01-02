/**
 * When git is asked where a build's commits are.
 *
 * @see src/server/app/where.ts
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Whereabouts } from "../../../../src/server/app/where.js";

const A = "a".repeat(40);
const B = "b".repeat(40);
let git: string;

beforeEach(() => {
  git = mkdtempSync(join(tmpdir(), "where-"));
  mkdirSync(join(git, "refs/remotes/origin"), { recursive: true });
  writeFileSync(join(git, "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(git, "refs/remotes/origin/main"), "one\n");
});
afterEach(() => rmSync(git, { recursive: true, force: true }));

/** A repository whose upstream has every commit but those in `unpushed`. */
const fakeGit = (unpushed: () => string[]) => vi.fn(async (_dir: string, args: string[]) => {
  if (args.includes("--git-dir")) return `${git}\n${git}`;
  if (args.includes("--symbolic-full-name")) return args.includes("HEAD") ? "refs/heads/main" : "refs/remotes/origin/main";
  if (args.includes("--verify")) return A;
  if (args.includes("--ignore-missing")) return [A, B].filter((sha) => args.includes(sha)).join("\n");
  return args.at(-1) === "HEAD" ? "" : unpushed().join("\n");
});

describe("Whereabouts", () => {
  it("answers at once with unknown, then with what git said", async () => {
    const where = new Whereabouts(fakeGit(() => [B]));
    where.check("/p", [A, B]);
    expect(where.of([A])).toBe("unknown");
    const before = where.id;
    await where.settled();
    expect(where.id).not.toBe(before);
    expect([where.of([A]), where.of([B]), where.of([A, B]), where.of([])]).toEqual(["pushed", "here", "here", "unknown"]);
  });

  it("asks again only when the branch, its upstream or the commits changed", async () => {
    let unpushed = [A];
    const ask = fakeGit(() => unpushed);
    const where = new Whereabouts(ask);
    where.check("/p", [A]);
    await where.settled();
    const asked = ask.mock.calls.length;
    where.check("/p", [A]);
    await where.settled();
    expect(ask).toHaveBeenCalledTimes(asked);

    unpushed = [];
    writeFileSync(join(git, "refs/remotes/origin/main"), "another\n");
    where.check("/p", [A]);
    await where.settled();
    expect(where.of([A])).toBe("pushed");
  });

  it("keeps what it knew when git fails, leaves git alone for a while, then asks again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      let unpushed = [A];
      let fails = false;
      const answers = fakeGit(() => unpushed);
      const ask = vi.fn(async (dir: string, args: string[]) => {
        if (fails) throw new Error("git rev-parse did not finish");
        return answers(dir, args);
      });
      const where = new Whereabouts(ask);
      const look = async () => {
        where.check("/p", [A]);
        await where.settled();
        return where.of([A]);
      };
      expect(await look()).toBe("here");

      fails = true;
      unpushed = [];
      writeFileSync(join(git, "refs/remotes/origin/main"), "pushed\n");
      expect(await look()).toBe("here");
      const asked = ask.mock.calls.length;
      fails = false;
      expect(await look()).toBe("here");
      expect(ask).toHaveBeenCalledTimes(asked);

      vi.setSystemTime(Date.now() + 31_000);
      expect(await look()).toBe("pushed");
      expect(warned).toHaveBeenCalledTimes(1);
    } finally {
      warned.mockRestore();
      vi.useRealTimers();
    }
  });

  it("never gives git something that is not a commit id", async () => {
    const ask = fakeGit(() => []);
    const where = new Whereabouts(ask);
    where.check("/p", ["--output=/tmp/x", "HEAD"]);
    await where.settled();
    expect(ask).not.toHaveBeenCalled();
  });
});
