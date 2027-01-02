/**
 * What the app makes of hench's answers about the person's own files: a
 * refusal is never "there are no copies", and a file git ignores, of which
 * there is no copy, counts too.
 *
 * @see src/server/app/own-files.ts
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const hench = vi.hoisted(() => ({
  asked: [] as string[][],
  answers: {} as Record<string, { stdout?: unknown; stderr?: string }>,
}));

vi.mock("@n-dx/llm-client", async (original) => ({
  ...await original<typeof import("@n-dx/llm-client")>(),
  exec: async (_bin: string, args: string[]) => {
    const own = args.slice(args.indexOf("unsaved") + 1, args.indexOf("--format=json"));
    hench.asked.push(own);
    const { stdout, stderr = "" } = hench.answers[own[0]!] ?? {};
    const isRefused = stdout === undefined || (stdout as { ok?: boolean }).ok === false;
    return { launched: true, exitCode: isRefused ? 1 : 0, error: null, stderr, stdout: stdout === undefined ? "" : JSON.stringify(stdout) };
  },
}));
vi.mock("../../../../src/server/app/build-processes.js", () => ({ hasEnded: async () => true }));

const { letGo, putFilesBack, readKept } = await import("../../../../src/server/app/own-files.js");

const RUN = "run-1";
const KNOWN = [{ run: RUN, files: ["notes.txt"], newer: [], replaced: false }];
const refusal = (code: string) => ({ ok: false, code, said: "Nothing was done.", files: [] });
const copies = (copy: object) => ({
  copies: [{ run: RUN, createdAt: "2027-01-02T00:00:00.000Z", files: [], notKept: [], replaced: 0, ...copy }],
});

beforeEach(() => {
  Object.assign(hench, { asked: [], answers: { done: { stdout: { run: RUN, deleted: true } } } });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("a refusal of hench's", () => {
  it.each(["build-running", "git-busy"])("is never \"no copies\": %s", async (code) => {
    hench.answers.list = { stdout: refusal(code) };
    expect(await readKept("/shop", KNOWN)).toBeNull();
  });

  it("says that n-dx is at work in the folder, or only that it did not work", async () => {
    for (const [code, busy] of [["build-running", true], ["git-busy", false]] as const) {
      hench.answers = { done: { stdout: refusal(code) }, "put-back": { stdout: refusal(code) } };
      expect(await letGo("/shop", RUN)).toBe(busy ? "busy" : false);
      expect(await putFilesBack("/shop", RUN)).toBe(busy ? "busy" : null);
    }
  });

  it("is known from an older hench too, which only prints it", async () => {
    hench.answers["put-back"] = { stderr: "Error: A build is running in this folder. Wait until it has ended, then try again.\n" };
    expect(await putFilesBack("/shop", RUN)).toBe("busy");
  });
});

it("a file that is as it was is named when what is staged for it is not", async () => {
  const same = { file: "same", index: "same" }, other = { file: "same", index: "changed" };
  hench.answers.list = { stdout: copies({ files: [{ path: "app.txt", ...other }, { path: "notes.txt", ...same }, { path: ".rex/a.md", ...other }] }) };
  expect(await readKept("/shop", KNOWN)).toEqual([{ run: RUN, files: [], staged: ["app.txt"], newer: [], replaced: false }]);
  // Once all was put back, what differs is what the person did since.
  hench.answers.list = { stdout: copies({ files: [{ path: "app.txt", ...other }], replaced: 1 }) };
  expect(await readKept("/shop", [{ ...KNOWN[0]!, files: [], replaced: true }])).toEqual([{ run: RUN, files: [], newer: [], replaced: true }]);
});

describe("a file git ignores, of which there is no copy", () => {
  it("keeps the copy while what was staged for it is not as it was", async () => {
    hench.answers.list = { stdout: copies({ notKept: [{ path: "settings.json", index: "changed" }] }) };
    expect(await readKept("/shop", KNOWN)).toEqual([{ run: RUN, files: [], newer: [], replaced: false, staged: ["settings.json"], noCopy: ["settings.json"] }]);
    expect(hench.asked).toEqual([["list"]]);
  });

  it("is no reason to keep one otherwise, nor is a file of n-dx's own", async () => {
    const notKept = [{ path: "settings.json", index: "same" }, { path: ".hench/runs/a.json", index: "changed" }];
    hench.answers.list = { stdout: copies({ notKept }) };
    expect(await readKept("/shop", KNOWN)).toEqual([]);
    expect(hench.asked).toEqual([["list"], ["done", RUN, "--yes"]]);
  });

  it("is told of when the build saved it in the project", async () => {
    hench.answers.list = { stdout: copies({ notKept: [{ path: "settings.json", index: "same" }] }) };
    expect(await readKept("/shop", [], "2027-01-01", ["settings.json", "app.txt"]))
      .toEqual([{ run: RUN, files: [], newer: [], replaced: false, saved: ["settings.json"], noCopy: ["settings.json"] }]);
  });

  it("is told apart from the files that are back, and is never said to be as it was", async () => {
    hench.answers["put-back"] = { stdout: {
      run: RUN, putBack: ["notes.txt"], alreadySame: [], failed: [], newer: ["notes.txt", "settings.json"],
      notKept: [{ path: "settings.json", index: "put-back" }, { path: "local.env", index: "same" }, { path: ".rex/config.json", index: "put-back" }],
    } };
    expect(await putFilesBack("/shop", RUN)).toEqual({ failed: [], newer: ["notes.txt"], stagedBack: ["settings.json"] });
  });

  it("is still told of after the next look", async () => {
    hench.answers.list = { stdout: copies({ files: [{ path: "notes.txt", file: "same", index: "same" }], replaced: 1 }) };
    const known = [{ ...KNOWN[0]!, files: [], replaced: true, stagedBack: ["settings.json"] }];
    expect(await readKept("/shop", known)).toEqual([expect.objectContaining({ run: RUN, stagedBack: ["settings.json"] })]);
  });
});
