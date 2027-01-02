/**
 * Every refusal of a build, provoked by what the start route, hench's check, a
 * run that ended or the save points answer: its sentence, what it needs and its
 * ways on. The answers carry a command, a home folder and an id each, and none
 * of those may reach a page.
 */

import { describe, expect, it } from "vitest";
import type { ActReply } from "../../../../src/shared/index.js";
import {
  busyWith, checkedOf, fromCheck, fromRoute, fromRunEnd, halfSetAside, KEEPS_A_COPY, leftBehind, noSavePoint, noTests, ownRefusal,
  planUsedUp, signedOut, type Asked,
} from "../../../../src/server/app/build-refusals.js";
import type { ActRefused } from "../../../../src/server/app/refusal.js";
import { filesFirst, keptSaid, leaveThem, notSetAside, recordOf, savedAsWell } from "../../../../src/server/app/stop-refusals.js";

const RUN = "0f8f2c1e-1111-4222-8333-444455556666";
const DIRT = `Run 'ndx work --task=${RUN}' in /Users/ann/shop, or git stash`;
const asked: Asked = {
  id: "R", without: ["no-tests"],
  requestOf: (task) => ({
    other: { id: "O", label: "Vouchers" }, own: { id: "R", label: "Gift cards" }, built: { id: "B", label: "Opening hours", isBuilt: true },
  })[task],
};
const again = { label: "Try again", act: "build-now", args: { id: "R", without: ["no-tests"] } };
const BLOCKED = "This is marked as blocked. Somebody may have done that on purpose.";
const anyway = { label: "Build it anyway", act: "build-now", args: { id: "R", without: ["no-tests", "blocked"] } };
const computer = { label: "See this computer", open: "/computer" }, ais = { label: "See your AIs", open: "/usage" };
const pending = { label: "See pending work", open: "/pending" };
const NOT_STARTED = "n-dx could not start this, and nothing was changed.";
const OLD = "This project's plan was saved by another version of n-dx. It has to be brought up to date before anything is built.";

const BUSY = {
  ok: false, needs: "busy", said: "n-dx is still busy in this folder, so this did not start. Try again in a moment.", ways: [again],
};

const refused = (refusal: ActRefused | null | undefined): Extract<ActReply, { ok: false }> => {
  if (!refusal) throw new Error("Nothing was refused.");
  expect(JSON.stringify(refusal.reply)).not.toMatch(/\/Users|ndx |stash|0f8f2c1e|hench|worktree|PRD|—/);
  return refusal.reply;
};

describe("an answer of the start route", () => {
  it.each<[string, number, Record<string, unknown>, string, string | undefined, unknown[]]>([
    ["restricted", 403, { restricted: true },
      "This project comes with settings that let the AI do more than usual on this computer. Look at them before anything is built.",
      "trust", [{ label: "See what they allow", open: "/trust" }]],
    ["changed settings", 409, { configChanged: true, paths: ["/Users/ann/x"] },
      "The settings that say what the AI may do here changed since the last build. Look at which ones before anything is built.",
      "trust", [{ label: "See which settings changed", open: "/trust" }]],
    ["no sandbox", 409, { sandboxGate: { code: "x" } },
      "n-dx cannot keep the AI inside this project's folder on this computer, so it did not start.", undefined, [computer]],
    ["a run that may work", 409, { run: { runId: RUN } },
      "A build of this was started on Monday and has not said that it ended.", "busy",
      [{ label: "See that build", open: "/building/R" }, { label: "Stop it", act: "stop-build", args: { id: "R" } }]],
    ["claimed", 409, { claimedBy: { worktreeRoot: "/Users/ann" } },
      "Another copy of this project on this computer is building this now.", "busy", [computer]],
    ["held", 409, { claimedBy: { reason: "uncommitted-work" } },
      "Another copy of this project has work on this that is not saved yet.", "busy", [computer]],
    ["another task here", 409, { error: "task other is already running in this checkout, and two runs collide", taskId: "other" },
      "n-dx is building \"Vouchers\" in this project. It builds one thing at a time here.", "busy",
      [{ label: "See that build", open: "/building/O" }, again]],
    ["blocked by another", 409, { blockedBy: [{ id: "own", status: "pending" }, { id: "other", status: "pending" }] },
      "This waits until \"Vouchers\" is finished.", undefined,
      [{ label: "Build that first", act: "build-now", args: { id: "O" } }, pending]],
    ["blocked by one that is built", 409, { blockedBy: [{ id: "built", status: "in_progress" }] },
      "This waits until \"Opening hours\" is kept.", undefined, [{ label: "See the result", open: "/result/B" }, pending]],
    ["blocked by something that isn't in the plan", 409, { blockedBy: [{ id: "gone" }] },
      "This is marked as waiting for something.", undefined, [pending]],
    ["blocked by nothing", 409, { blockedBy: [] }, BLOCKED, "blocked", [anyway]],
    ["blocked, with all it waited for finished", 409, { blockedBy: [{ id: "other", status: "completed" }] }, BLOCKED, "blocked", [anyway]],
    ["a finished one", 409, { error: "Task is in \"completed\" status and cannot be executed." },
      "This is built already.", undefined, [{ label: "See the result", open: "/result/R" }]],
    ["a folder that goes", 409, { error: "This worktree is being deleted; a run cannot start in it." },
      "This copy of the project is being deleted, so nothing can be built in it.", undefined, [computer]],
    ["nothing to migrate", 409, { error: "The PRD tree already matches this build's slug rule, so" }, OLD, undefined,
      [{ label: "About this project", open: "/about" }]],
    ["an old plan", 412, { migratable: true }, OLD, undefined, [{ label: "About this project", open: "/about" }]],
    ["no place yet", 400, { error: `Change "${RUN}" is in the Inbox and needs placement; place it` },
      "n-dx needs to know which part of the project this belongs to.", undefined, [{ label: "Choose a part", open: "/ask/R" }]],
    ["applied", 400, { error: `Change "${RUN}" is applied; it cannot accept` },
      "This is already in the project.", undefined, [{ label: "See what changed", open: "/about/changes" }]],
    ["closed", 400, { error: `Change "${RUN}" is closed (cancelled); reopen` },
      "This request is not in the plan anymore.", undefined, [pending]],
    ["not there", 404, { error: `Task "${RUN}" not found in PRD` }, "This request is not in the plan anymore.", undefined, [pending]],
    ["no plan", 404, { error: "PRD not found. Run 'rex init' first." },
      "This project's plan could not be read, so nothing was started.", undefined, [again]],
    ["paused", 503, { error: "New executions are paused." }, "Building is paused for this project.", undefined, [computer]],
    ["an update", 503, { held: true }, "n-dx is being updated. This can start once that is done.", undefined, [again]],
    ["a mistake of ours", 400, { error: "options.x is refused", key: "x" }, NOT_STARTED, undefined, [again]],
    ["one nobody knows", 409, { error: DIRT }, NOT_STARTED, undefined, [again]],
    ["one that broke", 500, { error: `Could not start '${DIRT}'` }, NOT_STARTED, undefined, [again]],
  ])("is said for %s", (_, status, body, said, needs, ways) => {
    const reply = refused(fromRoute(asked, status, { error: DIRT, ...body }, () => "on Monday"));
    expect(reply).toEqual({ ok: false, said, ways, ...(needs ? { needs } : {}) });
  });

  it("is no refusal when it started, waits, or was started already", () => {
    expect(fromRoute(asked, 202, { status: "started" })).toBeNull();
    expect(fromRoute(asked, 202, { queued: true, position: 2 })).toBeNull();
    expect(fromRoute(asked, 409, { error: "Task is already being executed" })).toBeNull();
    expect(fromRoute(asked, 409, { error: "Task is already starting from another request" })).toBeNull();
  });

  it("gives back what the app's own part of the start refused", () => {
    const own = busyWith(asked, { id: "O", label: "Vouchers" });
    expect(fromRoute(asked, 409, JSON.parse(JSON.stringify(ownRefusal(own))) as Record<string, unknown>)?.reply).toEqual(own.reply);
  });
});

describe("what hench's check finds", () => {
  const check = (code: string, files: string[] = [], message = DIRT) =>
    refused(fromCheck(asked, checkedOf({ refusals: [{ code, message, files }] }).refusals, "Claude"));

  it.each<[string, string[], string, string | undefined, unknown[]]>([
    ["vendor-unset", [], "No AI is chosen for this project yet.", undefined, [{ label: "Choose one", open: "/usage" }]],
    ["vendor-cli-missing", [], "Claude is not on this computer, so nothing can be built yet.", undefined, [ais]],
    ["provider-unsupported", [], "The AI model this project is set to use cannot build things.", undefined, [ais]],
    ["model-vendor-mismatch", [], "The AI model this project is set to use cannot build things.", undefined, [ais]],
    ["prd-unreadable", [], "This project's plan could not be read, so nothing was started.", undefined, [again]],
    ["tree-not-conformant", [], OLD, undefined, [{ label: "About this project", open: "/about" }]],
    ["unsaved-unreadable", ["a.txt"], "n-dx could not keep a copy of a.txt, so it did not start. Nothing was changed.", undefined, [again]],
    ["unsaved-unreadable", [], "n-dx could not keep a copy of your unsaved files, so it did not start. Nothing was changed.", undefined, [again]],
    ["unsaved-no-room", [], "This computer has no room for a copy of your unsaved files, so the build did not start. Nothing was changed. "
      + "Make some room, then try again.", undefined, [again]],
    ["unsaved-no-git", [], "This project is not kept in git, and without that n-dx can't keep your files as they are. So it did not start.",
      undefined, [again]],
    ["unsaved-repository", ["lib"], "lib is a project of its own inside this one, and has work that is not saved. "
      + "n-dx can't be sure to keep all of it, so it did not start.", undefined, [again]],
    ["something-new", [], NOT_STARTED, undefined, [again]],
  ])("%s with %j", (code, files, said, needs, ways) => {
    expect(check(code, files)).toEqual({ ok: false, said, ways, ...(needs ? { needs } : {}) });
  });

  it.each([
    ["merge", "Changes from somewhere else are half merged into this folder. Finish that or cancel it, then build this."],
    ["cherry-pick", "Changes from somewhere else are half merged into this folder. Finish that or cancel it, then build this."],
    ["patch", "Changes from somewhere else are half merged into this folder. Finish that or cancel it, then build this."],
    ["rebase", "A change to this project's history is half done in this folder. Finish that or cancel it, then build this."],
    ["revert", "A change to this project's history is half done in this folder. Finish that or cancel it, then build this."],
  ])("git in the middle of a %s", (kind, said) => {
    expect(check("git-in-progress", [], `Git is in the middle of a ${kind} in this folder.`)).toEqual({ ok: false, needs: "busy", said, ways: [again] });
  });

  it("names up to three unsaved files, and says each time that a copy is kept and what is not in it", () => {
    const way = { label: "Build anyway", act: "build-now", args: { id: "R", without: ["no-tests", "unsaved-work"] }, note: KEEPS_A_COPY };
    expect(check("dirty-tree", ["a", "b", "c", "d", "e"])).toEqual({
      ok: false, needs: "unsaved-work", ways: [way],
      said: "a, b, c and 2 more have changes that are not saved yet. The build would work on top of them and leave them as they are.",
    });
    expect(check("dirty-tree", ["a"]).said).toMatch(/^a has changes that are not saved yet\./);
    expect(check("dirty-tree").ways).toEqual([way]);
    expect(KEEPS_A_COPY).toBe("n-dx keeps a copy of your unsaved files. Files git is set to ignore aren't copied.");
  });

  it("says what can't be accepted before what can, and leaves the route's own to the route", () => {
    const refusals = [{ code: "dirty-tree", message: "", files: ["a"] }, { code: "vendor-unset", message: "", files: [] }];
    expect(refused(fromCheck(asked, refusals, "Claude")).said).toBe("No AI is chosen for this project yet.");
    expect(fromCheck(asked, [{ code: "not-actionable", message: "", files: [] }], "Claude")).toBeNull();
  });

  it("offers to build without a check, for this build only", () => {
    expect(refused(noTests({ ...asked, without: ["unsaved-work"] }))).toEqual({
      ok: false, needs: "no-tests",
      said: "This project has no automatic check, so nothing would test what gets built. You would be the one to try it.",
      ways: [{ label: "Build without a check", act: "build-now", args: { id: "R", without: ["unsaved-work", "no-tests"] } }],
    });
  });

  it("says when the AI is signed out or its plan is used up", () => {
    expect(refused(signedOut(asked, "Claude"))).toEqual({
      ok: false, needs: "sign-in", said: "Claude is signed out on this computer. Sign in, then build this.", ways: [ais, again],
    });
    expect(refused(planUsedUp("Claude", "Monday at 9:00 am"))).toEqual({
      ok: false, needs: "plan-limit", ways: [{ label: "See your plan", open: "/usage" }],
      said: "Claude has used up what its plan allows for now. It takes new work again Monday at 9:00 am.",
    });
  });
});

describe("a run that ended before it did anything", () => {
  it.each([
    ["NDX_CLI_MEMORY_THRESHOLD", "This computer is short of memory right now, so the build did not start."],
    ["NDX_CLI_CONCURRENCY_LIMIT", "This project is already building as much as it is set to."],
    ["NDX_CLI_UNSAVED_NO_ROOM", /^This computer has no room for a copy/],
    ["NDX_CLI_CONFIG_CHANGED_SINCE_RUN", /^The settings that say what the AI may do here changed/],
  ])("%s", (code, said) => {
    expect(refused(fromRunEnd(asked, `[${code}] ${DIRT}`)).said).toMatch(said);
  });
  it.each([
    "n-dx is already working on the files of this folder or on copies of them. Wait until that has ended, then try again.",
    "A build is running in this folder. Wait until it has ended, then try again.",
    "A build is running in another project of this repository, /repo/shop. Wait until it has ended, then try again.",
  ])("knows that n-dx is at work in the folder: %s", (said) => {
    expect(refused(fromRunEnd(asked, `a line before\nError: [NDX_CLI_GENERIC] ${said}\n`))).toEqual(BUSY);
    // Somebody's own words about it are no refusal.
    expect(fromRunEnd(asked, `It says: ${said}`)).toBeUndefined();
  });
  it("says nothing of an end nobody knows", () => { expect(fromRunEnd(asked, DIRT)).toBeUndefined(); });
});

describe("no save point before a step", () => {
  it("says so when n-dx is at work in the folder", () => {
    expect(refused(noSavePoint(asked, { code: "build-running", files: [] }))).toEqual(BUSY);
  });
  it.each(["git-busy", "no-repository", "not-saved", "changed-meanwhile", "no-answer", "failed", "one-to-come"])("%s", (code) => {
    expect(refused(noSavePoint(asked, { code, files: ["a"] }))).toEqual({
      ok: false, said: "n-dx could not keep a copy of this folder first, so it did not start.", ways: [again],
    });
  });
  it("names a file that can't be read", () => {
    expect(refused(noSavePoint(asked, { code: "unreadable", files: ["a"] })).said)
      .toBe("n-dx could not keep a copy of a, so it did not start. Nothing was changed.");
  });
  it("names the request whose step is only partly set aside", () => {
    expect(refused(halfSetAside({ id: "O", label: "Vouchers" }))).toMatchObject({
      said: "A build of \"Vouchers\" was stopped, and part of what it had done is still in this folder.",
      ways: [{ label: "Set it aside", act: "stop-build", args: { id: "O" } }],
    });
  });
});

describe("what an earlier build left in the folder", () => {
  it.each([
    ["R", "What the last build of this had done is still in the folder."],
    ["other", "What the build of \"Vouchers\" had done is still in the folder."],
    ["one that is not in the plan anymore", "What another build had done is still in the folder."],
  ])("of %s", (request, said) => {
    const way = { label: "Set it aside", act: "stop-build", args: { id: request } };
    expect(refused(leftBehind(asked, request, false))).toMatchObject({ needs: "unsaved-work", said, ways: [way] });
    expect(refused(leftBehind(asked, request, true)).ways).toMatchObject([
      way, { label: "Build anyway", act: "build-now", args: { id: "R", without: ["no-tests", "unsaved-work"] } },
    ]);
  });
});

describe("a stopped step that can't be set aside", () => {
  const START = "The build is stopped. What it had done is still in the folder, because ";
  it.each<[string, string[], string, boolean]>([
    ["files-differ", ["a"], `${START}a can't be told apart from your own work.`, true],
    ["changed-meanwhile", ["a"], `${START}a keeps changing.`, true],
    ["not-saved", [], `${START}something in this folder keeps changing.`, true],
    ["git-busy", [], `${START}git is busy in this folder.`, true],
    ["in-the-way", ["a"], `${START}a is in the way, and n-dx keeps no copy of files git ignores.`, true],
    ["repository-changed", ["lib"], `${START}lib is a project of its own inside this one and changed too.`, true],
    ["unreadable", ["a"], `${START}a can't be read.`, true],
    ["copy-damaged", [], `${START}the copy from before the build can't be used.`, false],
    ["not-found", [], `${START}the copy from before the build can't be used.`, false],
    ["other-folder", [], `${START}the copy from before the build can't be used.`, false],
    ["no-repository", [], `${START}the copy from before the build can't be used.`, false],
    ["failed", [], `${START}n-dx could not set it aside.`, true],
    ["one-to-come", [], `${START}n-dx could not set it aside.`, true],
    ["not-undone", ["a"], "The build is stopped. Part of what it had done is still in the folder, because a could not be written. "
      + "n-dx has a copy of it.", true],
    ["not-written", ["a"], "The build is stopped. Part of what it had done is still in the folder, because a could not be written. "
      + "n-dx has a copy of it.", true],
    ["not-noted", [], "n-dx could not find out whether what it had done was set aside.", true],
    ["no-answer", [], "n-dx could not find out whether what it had done was set aside.", true],
    ["build-running", [], `${START}n-dx is still busy in this folder.`, true],
    ["not-ended", [], "The build is stopped, but the AI has not ended yet. What it had done is still in the folder.", true],
  ])("%s with %j", (code, files, said, canTryAgain) => {
    const reply = refused(notSetAside("R", { code, files }, null));
    expect(reply.said).toBe(said);
    const taken = expect.stringMatching(/^Everything that changed in this folder/);
    const tryAgain = { label: "Try again", act: "stop-build", args: { id: "R" }, note: taken };
    // As long as only the person can change it, there has to be a way past it.
    const isStuck = ["files-differ", "in-the-way", "repository-changed", "unreadable", "failed", "one-to-come"].includes(code);
    const args = { id: "R", without: ["unsaved-work"] };
    const over = { label: "Build anyway", act: "build-now", args, note: expect.stringContaining(KEEPS_A_COPY) };
    expect(reply.ways).toEqual(canTryAgain ? [tryAgain, ...(isStuck ? [over] : [])] : [pending]);
    const record = recordOf({ code, files });
    expect(record.cantSetAside).toBe(isStuck ? true : undefined);
    expect(recordOf({ code, files, isHalf: true }).cantSetAside).toBeUndefined();
    expect(record.stillInFolder).toBe(canTryAgain ? true : undefined);
    expect(record.trouble).toMatch(/^(What|Part of what) it had done is still in the folder\.$|^n-dx could not find out/);
  });

  it("says why on the record as well", () => {
    expect(recordOf({ code: "changed-meanwhile", files: ["app.log"] })).toEqual({
      trouble: "What it had done is still in the folder.", troubleWhy: "app.log keeps changing, so it could not be set aside.", stillInFolder: true,
    });
  });

  it("offers to stop the app that runs, and leaves the dashboard's own alone", () => {
    const still = { code: "not-saved", files: ["app.log"] };
    expect(refused(notSetAside("R", still, "run")).ways).toMatchObject([
      { label: "Stop the app that is running", act: "stop-trying", args: {} }, { act: "stop-build" },
    ]);
    const built = refused(notSetAside("R", still, "build"));
    expect(built.said).toMatch(/The dashboard is running something in this folder\.$/);
    expect(built.ways).toMatchObject([{ act: "stop-build" }]);
  });
});

describe("the person's own files", () => {
  const kept = [{ run: RUN, files: ["a", "b", "c"], newer: [], replaced: true }];
  it("are named, with a way for either answer", () => {
    expect(keptSaid(kept)).toBe("a, b and c, files of your own, changed while this was being built. "
      + "n-dx kept a copy of them as they were, on this computer.");
    expect(keptSaid([{ ...kept[0]!, files: ["a", "b", "c", "d", "e"] }])).toMatch(/^a, b, c and 2 more of your own files changed/);
    // Nobody knows whether it was the build or the person, and what the person did goes as well.
    expect(refused(filesFirst("R", kept))).toMatchObject({
      said: "The build is stopped. What it had done is still in the folder, because files of your own changed while it was being built: a, b and c.",
      ways: [{ act: "files-back", note: expect.stringMatching(/^What you changed in them yourself/) }, { act: "files-fine" }],
    });
    expect(leaveThem("R", kept)).toMatchObject({ note: "This also deletes what was there before you put your files back." });
    expect(leaveThem("R", [{ ...kept[0]!, replaced: false }])).not.toHaveProperty("note");
  });
  it("are said to have been saved in the project, beside what became of the others", () => {
    const one = [{ ...kept[0]!, files: [], saved: ["a"] }];
    expect(keptSaid(one)).toBe("a, a file of your own, was saved in the project while this was being built, though you had not saved it yet.");
    expect(keptSaid([{ ...kept[0]!, files: ["b"], saved: ["a", "b"] }])).toBe(
      "a and b, files of your own, were saved in the project while this was being built, though you had not saved them yet. "
        + "b, a file of your own, changed while this was being built. n-dx kept a copy of it as it was, on this computer.",
    );
    expect(refused(savedAsWell("R", one))).toMatchObject({
      said: "a is in the folder as you had it, but it is saved in the project too. n-dx can't undo that here.", ways: [{ act: "files-fine" }],
    });
    // Without a copy nobody can say that it is as it was.
    expect(refused(savedAsWell("R", [{ ...one[0]!, noCopy: ["a"] }])).said).toBe("a is saved in the project. n-dx can't undo that here.");
  });
  it("are said to be older than the project's when they are", () => {
    expect(keptSaid([{ ...kept[0]!, files: [], newer: ["a"] }]))
      .toBe("a is as you had it. The project has a newer version of it by now, so look at both before you save it.");
  });
  it("are told of when only what is staged for them changed", () => {
    const staged = { ...kept[0]!, files: [], staged: ["a"] };
    expect(keptSaid([staged])).toBe("What is staged for a changed while this was being built. n-dx kept a copy of it as it was, on this computer.");
    // That it was saved says it already.
    expect(keptSaid([{ ...staged, saved: ["a"] }])).toBe("a, a file of your own, was saved in the project while this was being built, though you had not saved it yet.");
  });
  it("are said to be back only as far as n-dx knows, when git ignores them", () => {
    const back = { ...kept[0]!, files: [], stagedBack: ["a"] };
    expect(keptSaid([back])).toBe("What you had staged for a is back. n-dx has no copy of the file itself, because git ignores it, "
      + "so check that it is as you had it.");
    expect(keptSaid([{ ...back, newer: ["b"], stagedBack: ["a", "c"] }])).toBe(
      "b is as you had it. The project has a newer version of it by now, so look at both before you save it. "
        + "What you had staged for a and c is back. n-dx has no copies of the files themselves, because git ignores them, "
        + "so check that they are as you had them.",
    );
  });
});
