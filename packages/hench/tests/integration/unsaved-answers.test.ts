import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hermeticEnv } from "../../../../tests/hermetic-harness.mjs";
import { cmdSavePoints } from "../../src/cli/commands/save-points.js";
import { cmdUnsaved } from "../../src/cli/commands/unsaved.js";
import { noteProject } from "../../src/process/checkout-builds.js";
import { ProcessLimiter } from "../../src/process/limiter.js";
import { makeSavePoint } from "../../src/process/save-points.js";
import { createCopy } from "../../src/process/unsaved-copy.js";
import { recordUnsavedEntries } from "../../src/process/unsaved-files.js";
import { leaveOutIgnored } from "../../src/process/unsaved-ignored.js";
import { copyRequestRepo, RequestRepo, REQUEST } from "../helpers/request-repo.js";

/** What `hench unsaved` and `hench save-points` answer is true, says how to go on, and is JSON when asked for. */

const CLI = join(import.meta.dirname, "../../dist/cli/index.js");
const RUN = "11111111-1111-4111-8111-111111111111";

let r: RequestRepo;
let printed: string[];
let cleanup: string[];

beforeEach(() => {
  r = copyRequestRepo();
  cleanup = [r.root];
  printed = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => { printed.push(args.join(" ")); });
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = 0;
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "unsaved-answers-"));
  cleanup.push(dir);
  return dir;
};
/** The copy a build makes of the files that are unsaved now. */
const copy = async (): Promise<unknown> => createCopy(r.dir, RUN, await leaveOutIgnored(r.root, await recordUnsavedEntries(r.dir)));
const COMMANDS = { unsaved: cmdUnsaved, "save-points": cmdSavePoints };

/** What a command prints, and its error when it has one, as one text. */
async function told(command: keyof typeof COMMANDS, args: string[], flags: Record<string, string> = {}): Promise<string> {
  printed = [];
  const error = await COMMANDS[command](args, flags).then(() => undefined, (err: Error & { suggestion?: string }) =>
    [err.message, err.suggestion ?? ""].join("\n"));
  return [...printed, error ?? ""].join("\n");
}
const answer = async (command: keyof typeof COMMANDS, args: string[], flags: Record<string, string> = {}): Promise<any> =>
  JSON.parse(await told(command, args, { format: "json", ...flags }));

describe("a file that was taken out of git and ignored, of which there is no copy", () => {
  beforeEach(async () => {
    r.put(".gitignore", `${r.read(".gitignore")}keep.txt\n`);
    r.commit("ignored");
    r.git("rm", "-q", "--cached", "keep.txt");
    r.put("keep.txt", "the person's\n");
    r.put("other.txt", "the person's\n");
    await copy();
    r.put("keep.txt", "the build's\n");
  });
  const NO_COPY = /keep\.txt.*n-dx kept no copy of it because git ignores it, and can't tell whether it is as it was/;

  it("is not said to be as it was", async () => {
    const list = await told("unsaved", ["list", r.dir]);
    expect(list).toMatch(NO_COPY);
    expect(list).not.toContain("keep.txt: as it was");
    expect((await answer("unsaved", ["list", r.dir])).copies).toMatchObject([
      { files: [{ path: "other.txt", file: "same" }], notKept: [{ path: "keep.txt", index: "same" }] },
    ]);
  });

  it("is not said to be put back, and nothing is written to it", async () => {
    r.put("other.txt", "the build's\n");
    expect(await answer("unsaved", ["put-back", r.dir])).toMatchObject({
      putBack: ["other.txt"], alreadySame: [], notKept: [{ path: "keep.txt", index: "same" }], failed: [],
    });
    expect([r.read("other.txt"), r.read("keep.txt")]).toEqual(["the person's\n", "the build's\n"]);
    const again = await told("unsaved", ["put-back", r.dir]);
    expect(again).toMatch(NO_COPY);
    expect(again).toContain("Already as it was: other.txt");
    expect(again).not.toMatch(/(Put back|Already as it was): keep\.txt/);
  });

  it("only its index entry is said to be put back when that was changed", async () => {
    r.git("reset", "-q", "--", "keep.txt");
    expect(await told("unsaved", ["put-back", r.dir], { path: "keep.txt" })).toMatch(/Put back in git's index only: keep\.txt/);
    expect(r.git("diff", "--cached", "--name-status").trim()).toBe("D\tkeep.txt");
    expect(r.read("keep.txt")).toBe("the build's\n");
  });
});

describe("hench unsaved --format=json refuses in JSON, with exit code 1", () => {
  it("whatever the reason", async () => {
    const refusal = async (...args: string[]): Promise<any> => {
      process.exitCode = 0;
      const said = await answer("unsaved", [...args, r.dir]);
      expect([said.ok, process.exitCode, said.said.length > 10, said.files]).toEqual([false, 1, true, []]);
      return said.code;
    };
    expect(await refusal("put-back")).toBe("not-found");
    r.put("other.txt", "the person's\n");
    await copy();
    expect(await refusal("put-back", "another-run")).toBe("not-found");
    expect(await refusal("done")).toBe("needs-yes");
    writeFileSync(join(r.commonDir(), "MERGE_HEAD"), `${r.head()}\n`);
    expect(await refusal("put-back")).toBe("git-busy");
    const build = new ProcessLimiter(r.at(".hench"), 3);
    await build.acquire();
    try {
      for (const sub of ["list", "put-back", "done"]) expect(await refusal(sub)).toBe("build-running");
    } finally {
      await build.release();
    }
  });

  it("also before the command itself: what there is not, a folder that is not set up, and one outside git", () => {
    const plain = tempDir();
    const ask = (...args: string[]): any => {
      const { stdout, status } = spawnSync(process.execPath, [CLI, "unsaved", ...args, "--format=json"], {
        cwd: r.dir, encoding: "utf-8", env: hermeticEnv(),
      });
      return { ...JSON.parse(stdout), status };
    };
    expect(ask()).toMatchObject({ ok: false, code: "usage", status: 1 });
    expect(ask("frob")).toMatchObject({ ok: false, code: "usage", status: 1 });
    expect(ask("list", plain)).toMatchObject({ ok: false, code: "not-set-up", status: 1 });
    mkdirSync(join(plain, ".hench"));
    expect(ask("list", plain)).toMatchObject({ ok: false, code: "no-repository", status: 1 });
  }, 600_000);
});

describe("a refusal says what is the matter", () => {
  /** The project is a folder of the repository from here on, next to another one. */
  const twoProjects = (): string[] => ["one", "two"].map((name) => {
    r.put(`${name}/a.txt`, "a\n");
    mkdirSync(r.at(`${name}/.hench/locks`), { recursive: true });
    return r.at(name);
  });

  it("when the build runs in another project of the repository, which one", async () => {
    const [one, two] = twoProjects();
    r.commit("two projects");
    await noteProject(two!);
    const build = new ProcessLimiter(join(two!, ".hench"), 3);
    await build.acquire();
    try {
      for (const said of [await told("unsaved", ["list", one!]), await told("save-points", ["save", one!], { for: REQUEST })]) {
        expect(said).toMatch(/A build is running in another project of this repository, .*two\. Wait until it has ended, then try again\./);
      }
      expect(await told("unsaved", ["list", two!])).toContain("A build is running in this folder.");
    } finally {
      await build.release();
    }
  });

  it("when the worktree was made again in the same place, not that it is of another folder", async () => {
    const at = join(tempDir(), "linked");
    const add = (): string => r.git("worktree", "add", "-q", "--force", "-B", "side", at);
    add();
    const { id } = await makeSavePoint(at, REQUEST);
    r.git("worktree", "remove", "--force", at);
    add();

    const refused = await answer("save-points", ["set-aside", id, at]);
    expect(refused).toMatchObject({ ok: false, code: "other-folder" });
    expect(refused.said).toBe(
      "This save point belongs to an earlier copy of the project that stood in this folder. Nothing was changed.",
    );
    expect(await told("save-points", ["list", at])).toMatch(/, from an earlier copy of the project in this folder/);
    expect((await answer("save-points", ["list", at])).savePoints).toMatchObject([{ id, here: false, earlier: true }]);
    // From elsewhere its folder is what tells it.
    expect((await answer("save-points", ["set-aside", id, r.dir])).said).toMatch(/is of another folder: .*linked/);
  });

  it("when git is missing or can't read the repository, not that there is none", async () => {
    const empty = tempDir();
    const ask = (command: string, sub: string, env: NodeJS.ProcessEnv): any => JSON.parse(spawnSync(
      process.execPath, [CLI, command, sub, "--format=json"], { cwd: r.dir, encoding: "utf-8", env },
    ).stdout);
    for (const command of ["unsaved", "save-points"]) {
      expect(ask(command, "list", { ...hermeticEnv(), PATH: empty, Path: empty }))
        .toMatchObject({ ok: false, code: "failed", said: expect.stringMatching(/can't find git .* Install git, then try again\./) });
    }
    writeFileSync(join(r.commonDir(), "HEAD"), "");
    for (const command of ["unsaved", "save-points"]) {
      expect(ask(command, "list", hermeticEnv()))
        .toMatchObject({ ok: false, code: "failed", said: expect.stringMatching(/^Git could not read this folder\. .*git status/) });
    }
  }, 600_000);

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "when a project where a build may run can't be read, which folder that is", async () => {
      const [one, two] = twoProjects();
      await noteProject(two!);
      for (const closed of [join(two!, ".hench", "locks"), r.at("two")]) {
        chmodSync(closed, 0o000);
        try {
          for (const said of [await told("unsaved", ["list", one!]), await told("save-points", ["save", one!], { for: REQUEST })]) {
            expect(said).toMatch(/can't read .*two.*, so it can't tell whether a build is running there\./);
            expect(said).toContain("Allow n-dx to read it, then try again.");
          }
        } finally {
          chmodSync(closed, 0o755);
        }
      }
    },
  );
});
