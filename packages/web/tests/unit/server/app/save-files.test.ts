/**
 * What a page is told about saving files somebody added: every refusal, which
 * files a stopped build is about, and when hench is asked about them.
 *
 * @see src/server/app/save-files-refusals.ts, run-facts.ts, requests.ts and unsaved-now.ts
 */

import { mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { V2Tree } from "../../../../src/server/rex-gateway.js";
import { argsOf } from "../../../../src/server/app/act-args.js";
import type { JudgedRun } from "../../../../src/server/app/builds.js";
import { planOf } from "../../../../src/server/app/plan.js";
import type { ActRefused } from "../../../../src/server/app/refusal.js";
import { troubleOf } from "../../../../src/server/app/request-stage.js";
import { composeRequests, readRequests, type AskedBuild } from "../../../../src/server/app/requests.js";
import { mentionedIn, runFactsOf } from "../../../../src/server/app/run-facts.js";
import { notPutBack, notSaved } from "../../../../src/server/app/save-files-refusals.js";
import { UnsavedNow } from "../../../../src/server/app/unsaved-now.js";

const logo = { path: "logo.png", fingerprint: "one" }, notes = { path: "notes.txt", fingerprint: "two" };
const now = [{ ...logo, fingerprint: "other" }];
const reply = ({ reply: it }: ActRefused) => {
  const read = [it.said, ...it.ways.flatMap((way) => [way.label, "note" in way ? way.note : ""])].join("\n");
  expect(read).not.toMatch(/hench|hook|commit|index|stage|—/i);
  return it;
};
const saves = (label: string, files: unknown[]) => expect.objectContaining({ label, act: "save-files", args: { id: "R", files } });
const buildIt = { label: "Build it", act: "build-now", args: { id: "R" } };

describe("why files were not saved", () => {
  const one = (code: string, versions: unknown[] = now) => reply(notSaved({ id: "R", files: [logo] }, { code, files: ["logo.png"], versions: versions as typeof now }));
  const again = saves("Try again", [logo]);

  it.each<[string, RegExp, unknown[]]>([
    ["changed-since", /^logo\.png changed since this page showed it, so nothing was saved\. Look at it first/, [saves("Save it as it is now", now)]],
    ["ignored", /set to leave logo\.png out.*take it off its list of ignored files first/, [again]],
    ["deleted", /^logo\.png is not in the folder anymore/, [buildIt]],
    ["inner-repository", /^logo\.png belongs to a project of its own/, [buildIt]],
    ["build-running", /still busy/, [again]],
    ["git-busy", /half done.*Finish that or cancel it/, [again]],
    ["no-name", /doesn't know your name and email/, [again]],
    ["git-locked", /^Another program is using git in this folder, or left its lock there when it ended, so nothing was saved\. Close that program and try again\. If none is running, delete the file /, [again]],
    ["hook-refused", /^The project's own check didn't let logo\.png through, so nothing was saved\. Something in it may not be accepted, or the check can't run from the app\.$/, [again]],
    ["hook-words", /^This project checks the words that every change is saved with, .* So nothing was saved\.$/, [again]],
    ["hook-in-the-way", /^The app can't save logo\.png because of the project's own check\./, []],
    ["changed-meanwhile", /at the same moment/, [again]],
    ["not-noted", /^logo\.png is saved in the project, but .* Try again\.$/, [saves("Try again", now)]],
    ["no-answer", /could not find out/, [again]],
    ["something new", /^n-dx could not save logo\.png\. Nothing was changed\.$/, [again]],
  ])("%s", (code, said, ways) => {
    expect(one(code)).toMatchObject({ ok: false, said: expect.stringMatching(said), ways });
  });

  it("another prepared version is replaced only by a second press that says so", () => {
    const staged = [{ ...logo, staged: "100644 abc" }], it = one("staged-other", staged);
    expect(it.said).toBe("Another version of logo.png is prepared in git, so nothing was saved yet.");
    expect(it.ways).toEqual([{ ...saves("Save the version in the folder", staged).sample, note: expect.stringContaining("is replaced") }]);
  });

  it("says both of one that changed and has another version prepared", () => {
    expect(one("staged-other", [{ ...now[0], staged: "100644 abc" }]).said)
      .toBe("logo.png changed since this page showed it, and another version of it is prepared in git. Nothing was saved yet.");
    const both = reply(notSaved({ id: "R", files: [logo, notes] }, {
      code: "staged-other", files: ["logo.png", "notes.txt"], versions: [{ ...now[0]!, staged: "a" }, { ...notes, staged: "b" }],
    }));
    expect(both.said)
      .toBe("logo.png changed since this page showed it, and another version of logo.png and notes.txt is prepared in git. Nothing was saved yet.");
  });

  it("one that is marked to be taken out of the project is put back only by a button that says so, and the others can be saved", () => {
    const out = { ...logo, staged: "deleted" }, alone = one("taken-out", [out]);
    const putBack = (label: string, note: string, files: unknown[]) => ({ ...saves(label, files).sample, note });
    expect(alone.said).toBe(
      "logo.png is marked in git to be taken out of the project. That is often done with files that hold passwords. So nothing was saved yet. "
        + "Saving it puts it back in.",
    );
    const NOTE = "It becomes part of the project's history, with what is in it now.";
    expect(alone.ways).toEqual([putBack("Put it back in the project", NOTE, [out])]);
    const mixed = reply(notSaved({ id: "R", files: [logo, notes] }, { code: "taken-out", files: ["logo.png"], versions: [out, notes] }));
    expect([mixed.said, mixed.ways]).toEqual([alone.said, [saves("Save notes.txt", [notes]), putBack("Put it back in the project", NOTE, [out])]]);
    const both = [out, { ...notes, staged: "deleted" }];
    const two = reply(notSaved({ id: "R", files: [logo, notes] }, { code: "taken-out", files: ["logo.png", "notes.txt"], versions: both }));
    expect(two.said).toMatch(/^logo\.png and notes\.txt are marked .* Saving them puts them back in\.$/);
    expect(two.ways).toEqual([
      putBack("Put them back in the project", "They become part of the project's history, with what is in them now.", both),
    ]);
    expect(one("taken-out", [{ ...out, fingerprint: "other" }]).said)
      .toMatch(/^logo\.png changed since this page showed it, and it is marked in git to be taken out of the project\. That is often done/);
  });

  it("the project's own check changed it: the changed version can be saved, or theirs put back", () => {
    const changed = [{ path: "notes.txt", fingerprint: "new", mine: "644:abc" }, logo];
    const it = reply(notSaved({ id: "R", files: [notes, logo] }, { code: "hook-changed", files: ["notes.txt"], versions: changed }));
    // They may have typed in it themself while the check ran, and putting theirs back would go over that.
    expect(it.said).toBe("notes.txt changed while the project's own check ran, so nothing was saved yet.");
    expect(it.ways).toEqual([
      saves("Save the changed version", changed),
      {
        label: "Put my version back", act: "my-version-back", args: { id: "R", files: [changed[0]] },
        note: "It replaces what is in the file now, also what you typed meanwhile. Nothing is saved then.",
      },
    ]);
    const gone = reply(notSaved({ id: "R", files: [notes] }, {
      code: "hook-changed", files: ["notes.txt"], versions: [{ path: "notes.txt", fingerprint: "<absent>", mine: "644:abc" }],
    }));
    expect(gone.ways).toEqual([expect.objectContaining({ label: "Put my version back", note: "Nothing is saved then." })]);
  });

  it("offers the other files when only some can't be saved", () => {
    const it = reply(notSaved({ id: "R", files: [logo, notes] }, { code: "deleted", files: ["logo.png"], versions: [] }));
    expect(it.ways).toEqual([saves("Save notes.txt", [notes])]);
  });

  it("does not put their version over a file that changed again", () => {
    const args = { id: "R", files: [{ ...notes, mine: "644:abc" }] };
    expect(reply(notPutBack(args, { code: "changed-since", files: ["notes.txt"] }))).toMatchObject({ needs: "changed-since", ways: [buildIt] });
    expect(reply(notPutBack(args, { code: "failed", files: [] })).ways).toEqual([{ label: "Try again", act: "my-version-back", args }]);
  });

  it("can still put the others back when one of them changed again", () => {
    const [a, b, c] = ["a.txt", "b.txt", "c.txt"].map((path) => ({ path, fingerprint: "x", mine: "644:abc" })) as [typeof notes & { mine: string }, never, never];
    const put = (label: string, files: unknown[]) => ({ label, act: "my-version-back", args: { id: "R", files } });
    const two = reply(notPutBack({ id: "R", files: [a, b] }, { code: "changed-since", files: ["a.txt"] }));
    expect([two.said, two.ways]).toEqual(["a.txt changed again since then, so nothing was put back.", [put("Put my version of b.txt back", [b]), buildIt]]);
    expect(reply(notPutBack({ id: "R", files: [a, b, c] }, { code: "changed-since", files: ["a.txt"] })).ways).toEqual([put("Put the other 2 back", [b, c]), buildIt]);
  });
});

describe("the arguments", () => {
  it("need at least one file, each with what the page showed", () => {
    expect(argsOf("save-files", { id: "R", files: [logo] })).toEqual({ args: { id: "R", files: [logo] } });
    expect(argsOf("save-files", { id: "R", files: [] })).toEqual({ refused: "Choose a file first." });
    for (const files of [[{ path: "a" }], [{ ...logo, other: "x" }], Array.from({ length: 201 }, (_, i) => ({ ...logo, path: `${i}` }))]) {
      expect(argsOf("save-files", { id: "R", files })).toHaveProperty("refused");
    }
    expect(argsOf("my-version-back", { id: "R", files: [logo] })).toHaveProperty("refused");
  });
});

describe("the files the AI's last words name", () => {
  const paths = ["logo.png", "assets/icon.svg", "a/same.txt", "b/same.txt", "my notes.txt", "notes.txt"];
  it.each<[string, string[]]>([
    ["I need logo.png.", ["logo.png"]], ["See `./logo.png`, please", ["logo.png"]], ["Is \"logo.png\" yours?", ["logo.png"]],
    ["my-logo.png and logo.png.bak and img/logo.png and logo.pngx", []], ["../logo.png is elsewhere", []],
    ["icon.svg is missing", ["assets/icon.svg"]], ["assets/icon.svg", ["assets/icon.svg"]], ["old/icon.svg", []],
    ["same.txt", []], ["b/same.txt", ["b/same.txt"]], ["my notes.txt", ["my notes.txt"]], ["nothing", []],
  ])("%s", (text, named) => {
    expect(mentionedIn(text, paths)).toEqual(named);
  });

  it("any sign in a name is only that sign", () => {
    const odd = ["my-logo.png", "a+b (1) [x].txt", "$1^{2}|3.txt", "logo.png"];
    for (const name of odd) expect(mentionedIn(`I need "${name}" first.`, odd)).toEqual([name]);
  });
});

const RUN = { id: "r1", taskId: "c", status: "failed", startedAt: "2026-12-31T10:00:00.000Z", finishedAt: "2026-12-31T10:01:00.000Z" };
const factsOf = (more: Record<string, unknown>): JudgedRun => ({ ...runFactsOf({ ...RUN, ...more })!, log: { lines: [], stages: new Set() } as never });
const unsavedBefore = [{ path: "logo.png", file: "x", index: "" }, { path: "notes.txt", file: "y", index: "" }];
const copied = (commit?: string) => ({
  unsavedBefore, unsavedRefusal: { code: "unsaved-draft-copied", files: [{ path: "web/logo.png", copyOf: "logo.png", ...(commit ? { commit } : {}) }] },
});

describe("a build that did not finish", () => {
  const request = (run: JudgedRun, unsaved: string[], asked?: Partial<AskedBuild>, others: Record<string, AskedBuild> = {}) => composeRequests(
    readRequests(planOf({ product: [], changes: [{ type: "change", id: "c", title: "c", slug: "c", acceptanceCriteria: ["Works"] }] } as unknown as V2Tree), null), {
      runs: [run], today: "2026-12-31", stuckAfter: 3, whereIs: () => "unknown",
      unsaved: (path) => (unsaved.includes(path) ? { path, fingerprint: "now" } : undefined),
      ...(asked ? { asked: new Map([["c", { is: "failed", step: "c", since: "", ...asked } as AskedBuild], ...Object.entries(others)]) } : {}),
    },
  ).nodes[0]!;

  it("offers a file the AI named, and says no more than that it did", () => {
    const run = factsOf({ unsavedBefore, summary: "I could not add logo.png. Run npm install." }), it = request(run, ["logo.png", "notes.txt"]);
    expect(it.toSave).toEqual({
      said: "The AI mentioned logo.png, which isn't saved yet.", files: [{ path: "logo.png", fingerprint: "now" }],
    });
    expect(it.trouble).toBe("The build stopped before it finished.");
    expect(JSON.stringify(it)).not.toContain("npm");
  });

  it("offers nothing that is saved by now, was not unsaved then, or that the build changed", () => {
    const summary = "logo.png and other.txt";
    expect(request(factsOf({ unsavedBefore, summary }), ["other.txt"])).not.toHaveProperty("toSave");
    expect(request(factsOf({ unsavedBefore, summary, unsavedTouched: ["logo.png"] }), ["logo.png"])).not.toHaveProperty("toSave");
    expect(request(factsOf({ unsavedBefore, summary }), ["logo.png"], { filesKept: ["logo.png"] })).not.toHaveProperty("toSave");
    const other = { is: "failed", step: "d", since: "", filesKept: ["logo.png"] } as AskedBuild;
    expect(request(factsOf({ unsavedBefore, summary }), ["logo.png"], {}, { d: other })).not.toHaveProperty("toSave");
    expect(request(factsOf({ unsavedBefore, summary, host: "another-computer" }), ["logo.png"])).not.toHaveProperty("toSave");
    expect(request(factsOf({ unsavedBefore, summary, status: "completed" }), ["logo.png"])).not.toHaveProperty("toSave");
  });

  it("says why it stopped when that is on record, and names both files", () => {
    const it = request(factsOf({ ...copied(), summary: "notes.txt" }), ["logo.png", "notes.txt"]);
    expect(it).toMatchObject({
      trouble: "The build stopped because web/logo.png is a copy of logo.png, which you had not saved yet.",
      troubleWhy: "A build can use logo.png once it is saved in the project.", toSave: { files: [{ path: "logo.png", fingerprint: "now" }] },
    });
    expect(it.toSave).not.toHaveProperty("said");
  });

  it("says that a copy the AI saved stays in the project", () => {
    expect(troubleOf(factsOf(copied("abc")), null).troubleWhy)
      .toBe("web/logo.png is in the project already, and stays there when the work is set aside.");
  });
});

describe("UnsavedNow", () => {
  it("asks again only when a file or git's list changed, and not at all without files", async () => {
    const root = mkdtempSync(join(tmpdir(), "unsaved-now-")), index = join(root, "index");
    try {
      writeFileSync(index, "1");
      writeFileSync(join(root, "logo.png"), "1");
      const ask = vi.fn(async (_dir: string, paths: readonly string[]) => paths.map((path) => ({ path, fingerprint: String(ask.mock.calls.length) })));
      const unsaved = new UnsavedNow(ask, async () => ({ root, index }));
      const check = async (...paths: string[]) => {
        unsaved.check("/p", paths);
        await unsaved.settled();
      };
      await check();
      expect(ask).not.toHaveBeenCalled();
      await check("logo.png");
      await check("logo.png");
      expect([ask.mock.calls.length, unsaved.of("logo.png")]).toEqual([1, { path: "logo.png", fingerprint: "1" }]);
      for (const [path, text] of [[join(root, "logo.png"), "22"], [index, "22"]] as const) {
        const before = ask.mock.calls.length;
        writeFileSync(path, text);
        await check("logo.png");
        expect(ask.mock.calls.length).toBe(before + 1);
      }
      const { id } = unsaved;
      unsaved.saved(["logo.png"]);
      expect([unsaved.of("logo.png"), unsaved.id]).toEqual([undefined, id + 1]);
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
