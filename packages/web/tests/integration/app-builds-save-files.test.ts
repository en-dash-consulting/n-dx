/**
 * Saving files somebody added from the app: before a build, and after one that
 * stopped over them. The project is `helpers/build-project.ts`, and hench is
 * the real one. In the last test ndx is as well, and only the AI is a script.
 *
 * @see src/server/app/save-files.ts
 */

import { appendFileSync, chmodSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActReply, AppActs, FileShown, WayOn } from "../../src/shared/index.js";
import { lines } from "../../../hench/tests/helpers/request-repo.js";
import { buildOf } from "../../src/server/app/build-store.js";
import { BuildProject } from "../helpers/build-project.js";

// Each test starts servers, builds and git many times over, which takes long while other suites run.
vi.setConfig({ testTimeout: 90_000 });

let p: BuildProject;
beforeEach(async () => { p = await BuildProject.start(); });
afterEach(async () => {
  vi.restoreAllMocks();
  await p.stop();
});

const no = (reply: ActReply): Extract<ActReply, { ok: false }> => {
  if (reply.ok) throw new Error("It was not refused.");
  return reply;
};
const press = (way: WayOn | undefined): Promise<ActReply> => {
  if (!way || !("act" in way)) throw new Error(`Nothing to press: ${JSON.stringify(way)}`);
  return p.act(way.act, way.args);
};
const save = (id: string, files: FileShown[]): Promise<ActReply> => p.act("save-files", { id, files } satisfies AppActs["save-files"]);
const inLast = (): string[] => p.repo.git("show", "--name-only", "--format=", "HEAD").trim().split("\n");
const dirty = { resolve: { refusals: [{ code: "dirty-tree", message: "", files: ["logo.png"] }] } };
const hookNamed = (name: string, ...body: string[]): void => {
  // The test setup turns hooks off for every repository.
  p.repo.git("config", "core.hooksPath", p.repo.at(".git/hooks"));
  p.repo.put(`.git/hooks/${name}`, ["#!/bin/sh", ...body, ""].join("\n"));
  chmodSync(p.repo.at(`.git/hooks/${name}`), 0o755);
};
const hook = (...body: string[]): void => hookNamed("pre-commit", ...body);

/** What a build of a new request is refused with while these files are unsaved. */
async function refusedOver(files: Record<string, string>): Promise<{ id: string; files: FileShown[] }> {
  const { id } = await p.ask("Gift cards", ["Only"]);
  for (const [path, text] of Object.entries(files)) p.repo.put(path, text);
  p.says(dirty);
  const { needs, canSave } = no(await p.act("build-now", { id }));
  expect(needs).toBe("unsaved-work");
  return { id, files: canSave?.files ?? [] };
}

describe("before a build", () => {
  it("offers the files that can be saved, saves the one that is pressed alone, and then builds", async () => {
    p.repo.remove("other.txt");
    p.repo.nested("vendor/lib");
    const { id, files } = await refusedOver({ "logo.png": "the picture\n", "notes.txt": "mine\n" });
    expect(files.map(({ path }) => path)).toEqual(["logo.png", "notes.txt"]);
    expect((await p.state()).can).toContain("save-files");

    expect(await save(id, files.slice(0, 1))).toEqual({ ok: true, id });
    expect(inLast()).toEqual(["logo.png"]);
    expect(p.repo.git("status", "--porcelain", "notes.txt", "other.txt")).toBe(" D other.txt\n?? notes.txt\n");
    p.says({ resolve: { refusals: [] } });
    expect(await p.act("build-now", { id })).toEqual({ ok: true, id });
  });

  it("also tells them to somebody whose request was just saved", async () => {
    p.repo.put("logo.png", "the picture\n");
    p.says(dirty);
    const reply = no(await p.act("save", {
      said: "Gift cards", build: true, draft: {
        label: "Gift cards", plain: "Gift cards.", done: ["It works"], plan: ["Only"], fix: false, part: "a0000000-0000-4000-8000-000000000001",
      },
    }));
    expect(reply).toMatchObject({ needs: "unsaved-work", id: expect.any(String), canSave: { files: [{ path: "logo.png" }] } });
  });

  it("saves nothing that changed since, and the way on saves it as it is now", async () => {
    const { id, files } = await refusedOver({ "logo.png": "the picture\n" }), head = p.repo.head();
    p.repo.put("logo.png", "another picture\n");
    const reply = no(await save(id, files));
    expect(reply).toMatchObject({ needs: "changed-since", said: expect.stringContaining("changed since this page showed it") });
    expect(p.repo.head()).toBe(head);
    expect(await press(reply.ways[0])).toEqual({ ok: true, id });
    expect(p.repo.git("show", "HEAD:logo.png")).toBe("another picture\n");
  });

  it("asks once more before it replaces another version that is staged", async () => {
    const { id } = await p.ask("Gift cards", ["Only"]);
    p.repo.put("keep.txt", lines("keep", { 1: "staged" }));
    p.repo.git("add", "keep.txt");
    p.repo.put("keep.txt", "in the folder\n");
    p.says(dirty);
    const reply = no(await save(id, no(await p.act("build-now", { id })).canSave!.files));
    expect(reply.ways).toEqual([expect.objectContaining({ label: "Save the version in the folder", note: expect.stringContaining("replaced") })]);
    expect(await press(reply.ways[0])).toEqual({ ok: true, id });
    expect(p.repo.git("show", "HEAD:keep.txt")).toBe("in the folder\n");
  });

  it("says both of one that was edited after that question, and is staged otherwise", async () => {
    const { id } = await p.ask("Gift cards", ["Only"]);
    p.repo.put("keep.txt", "staged\n");
    p.repo.git("add", "keep.txt");
    p.repo.put("keep.txt", "in the folder\n");
    p.says(dirty);
    const first = no(await save(id, no(await p.act("build-now", { id })).canSave!.files));
    p.repo.put("keep.txt", "edited since\n");
    expect(no(await press(first.ways[0])).said)
      .toBe("keep.txt changed since this page showed it, and another version of it is prepared in git. Nothing was saved yet.");
  });

  it("puts a file that was taken out of the project back only after a press that says so, and can save the others alone", async () => {
    const { id } = await p.ask("Gift cards", ["Only"]), head = p.repo.head();
    p.repo.git("rm", "-q", "--cached", "keep.txt");
    p.repo.put("logo.png", "the picture\n");
    p.says(dirty);
    const { files } = no(await p.act("build-now", { id })).canSave!;
    expect(files.map(({ path }) => path).sort()).toEqual(["keep.txt", "logo.png"]);
    const reply = no(await save(id, files));
    expect(reply.said).toMatch(/^keep\.txt is marked in git to be taken out of the project\. That is often done with files that hold passwords\. So nothing was saved yet\./);
    expect(reply.ways.map(({ label }) => label)).toEqual(["Save logo.png", "Put it back in the project"]);
    expect(p.repo.head()).toBe(head);
    expect(await press(reply.ways[0])).toEqual({ ok: true, id });
    expect([inLast(), p.repo.git("ls-files", "--", "keep.txt")]).toEqual([["logo.png"], ""]);
    expect(await press(reply.ways[1])).toEqual({ ok: true, id });
    expect(p.repo.git("ls-files", "--", "keep.txt")).toBe("keep.txt\n");
  });

  it("can put the others back when one of them was edited again after the project's own check", async () => {
    const { id, files } = await refusedOver({ "a.txt": "mine\n", "b.txt": "mine\n" });
    hook("for f in a.txt b.txt; do echo gone > $f; git add $f; done");
    const reply = no(await save(id, files));
    p.repo.put("a.txt", "edited again\n");
    const next = no(await press(reply.ways[1]));
    expect([next.said, next.ways.map(({ label }) => label)])
      .toEqual(["a.txt changed again since then, so nothing was put back.", ["Put my version of b.txt back", "Build it"]]);
    expect(p.repo.read("b.txt")).toBe("gone\n");
    expect(await press(next.ways[0])).toEqual({ ok: true, id });
    expect([p.repo.read("a.txt"), p.repo.read("b.txt")]).toEqual(["edited again\n", "mine\n"]);
  });

  it("says that another program has git's lock and where it is, and that a check of the words stands in the way", async () => {
    const { id, files } = await refusedOver({ "logo.png": "the picture\n" }), head = p.repo.head();
    p.repo.put(".git/index.lock", "");
    expect(no(await save(id, files)).said).toMatch(/^Another program is using git in this folder.* delete the file \.git\/index\.lock\.$/);
    p.repo.remove(".git/index.lock");
    hookNamed("commit-msg", "exit 1");
    expect(no(await save(id, files))).toMatchObject({ said: expect.stringMatching(/^This project checks the words/), ways: [{ label: "Try again" }] });
    expect(p.repo.head()).toBe(head);
    hookNamed("commit-msg", "grep -Eq '^(feat|fix|chore): ' \"$1\"");
    expect(await save(id, files)).toEqual({ ok: true, id });
  });

  it("lets somebody save what the project's own check made of a file, or have theirs back", async () => {
    const { id, files } = await refusedOver({ "notes.txt": "the password is 1234\n" }), head = p.repo.head();
    hook("grep -q 1234 notes.txt || exit 0", "echo gone > notes.txt", "git add notes.txt");
    const reply = no(await save(id, files));
    expect(reply.said).toBe("notes.txt changed while the project's own check ran, so nothing was saved yet.");
    expect(await press(reply.ways[1])).toEqual({ ok: true, id });
    expect([p.repo.read("notes.txt"), p.repo.head()]).toEqual(["the password is 1234\n", head]);
    expect(await press(no(await save(id, files)).ways[0])).toEqual({ ok: true, id });
    expect(p.repo.git("show", "HEAD:notes.txt")).toBe("gone\n");
  });
});

describe("while a build is there", () => {
  it("saves nothing in its folder, whichever request asks", async () => {
    const other = await p.ask("Vouchers", ["Only"]), { id, files } = await refusedOver({ "logo.png": "the picture\n" }), head = p.repo.head();
    p.says({ resolve: { refusals: [] }, steps: { [other.steps[0]!]: { then: "waits" } } });
    expect(await p.act("build-now", { id: other.id })).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(buildOf(p.ctx, other.id)?.phase).toBe("running"), { timeout: 20_000 });
    for (const request of [id, other.id]) expect(no(await save(request, files)).needs).toBe("busy");
    expect(p.repo.head()).toBe(head);
  });

  it("saves nothing while one waits for its turn", async () => {
    const { hub, makeRoom } = await p.behindHub({ full: true });
    expect(hub).toContain("http");
    const { id, files } = await refusedOver({ "logo.png": "the picture\n" }), other = await p.ask("Vouchers", ["Only"]), head = p.repo.head();
    p.says({ resolve: { refusals: [] } });
    expect(await p.act("build-now", { id })).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(buildOf(p.ctx, id)?.phase).toBe("waiting"), { timeout: 20_000 });
    expect(no(await save(id, files))).toMatchObject({ needs: "busy", ways: [{ label: "Stop waiting", act: "stop-build" }] });
    expect(no(await save(other.id, files)).needs).toBe("busy");
    expect(p.repo.head()).toBe(head);
    await p.act("stop-build", { id });
    makeRoom();
  });

  it("does not save a file the build changed before somebody said which version is theirs", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.repo.put("notes.txt", "mine\n");
    p.says({ steps: { [steps[0]!]: { writes: { "notes.txt": "the build's\n" }, says: "I changed notes.txt", then: "fails" } } });
    await p.act("build-now", { id, without: ["unsaved-work"] });
    expect(await p.until(id, (r) => r.filesKept !== undefined)).not.toHaveProperty("toSave");
    const reply = no(await save(id, [{ path: "notes.txt", fingerprint: "any" }]));
    expect(reply.ways.map((way) => "act" in way && way.act)).toEqual(["files-back", "files-fine"]);

    const other = await p.ask("Vouchers", ["Only"]);
    p.repo.put("logo.png", "the picture\n");
    p.says(dirty);
    const { canSave, said } = no(await p.act("build-now", { id: other.id }));
    expect([said, canSave?.files.map(({ path }) => path)]).toEqual([expect.any(String), ["logo.png"]]);
  });
});

describe("after a build that did not finish", () => {
  it("offers a file the AI named as long as it is unsaved", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.repo.put("art/logo.png", "the picture\n");
    p.repo.put("notes.txt", "mine\n");
    p.says({ steps: { [steps[0]!]: { writes: { "app.txt": "half\n" }, says: "The file logo.png is not in the project.", then: "fails" } } });
    await p.act("build-now", { id, without: ["unsaved-work"] });
    const { toSave } = await p.until(id, (r) => r.toSave !== undefined) as { toSave?: { said: string; files: FileShown[] } };
    expect(toSave).toEqual({
      said: "The AI mentioned art/logo.png, which isn't saved yet.", files: [{ path: "art/logo.png", fingerprint: expect.any(String) }],
    });
    expect(await save(id, toSave!.files)).toEqual({ ok: true, id });
    expect(await p.request(id)).not.toHaveProperty("toSave");
  });
});

/** Claude's own program, as far as n-dx knows it: it puts the added picture where the pages are, and says so. */
const AI = `#!${process.execPath}
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
const say = (line) => process.stdout.write(JSON.stringify({ session_id: "s1", ...line }) + "\\n");
if (process.argv.includes("--version")) { console.log("2.1.0 (Claude Code)"); process.exit(0); }
if (process.argv[2] === "auth") { console.log(JSON.stringify({ loggedIn: true })); process.exit(0); }
process.stdin.resume();
mkdirSync("web", { recursive: true });
copyFileSync("logo.png", "web/logo.png");
writeFileSync("web/index.html", "<img src='logo.png'>\\n");
execFileSync("git", ["add", "web"]);
writeFileSync(".hench-commit-msg.txt", "feat: show the logo\\n");
say({ type: "system", subtype: "init", model: "m" });
say({ type: "assistant", message: { content: [{ type: "text", text: "The picture is on the page." }], usage: { input_tokens: 1, output_tokens: 1 } } });
say({ type: "result", subtype: "success", result: "The picture is on the page.", num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 } });
process.exit(0);
`;

describe.skipIf(process.platform === "win32")("with the real programs", () => {
  it("a request that needs an added picture is finished from the app alone", async () => {
    const { id } = await p.ask("A logo", ["Only"]);
    const ai = resolve(p.repo.at(".git"), "ai.mjs");
    writeFileSync(ai, AI);
    chmodSync(ai, 0o755);
    appendFileSync(p.repo.at(".gitignore"), ".n-dx.local.json\n");
    p.repo.put(".n-dx.json", JSON.stringify({ llm: { vendor: "claude" } }));
    p.repo.put(".n-dx.local.json", JSON.stringify({ llm: { claude: { cli_path: ai } } }));
    // What it does not say is hench's own default. Anything that lets the AI do more would have to be trusted first.
    p.repo.put(".hench/config.json", JSON.stringify({ schema: "hench/v1", provider: "cli", model: "sonnet", rexDir: ".rex" }));
    p.repo.put(".rex/config.json", JSON.stringify({ schema: "rex/v1", project: "shop", adapter: "file" }));
    p.repo.commit("settings", ".gitignore", ".n-dx.json", ".rex/config.json");
    vi.stubEnv("NDX_CLI_PATH", resolve(import.meta.dirname, "../../../core/cli.js"));
    p.repo.put("logo.png", "the picture\n");

    const before = no(await p.act("build-now", { id, without: ["no-tests"] }));
    expect(before).toMatchObject({ needs: "unsaved-work", canSave: { files: [{ path: "logo.png" }] } });
    expect(await press(before.ways[0])).toEqual({ ok: true, id });
    const stopped = await vi.waitFor(async () => {
      const now = await p.request(id);
      if (!now.toSave) throw new Error(JSON.stringify([now, p.runRecords().map((r) => [r.status, r.error]), buildOf(p.ctx, id)]));
      return now;
    }, { timeout: 80_000, interval: 250 });
    expect(stopped).toMatchObject({
      trouble: "The build stopped because web/logo.png is a copy of logo.png, which you had not saved yet.", stillInFolder: true,
      toSave: { files: [{ path: "logo.png" }] },
    });

    expect(await save(id, (stopped.toSave as { files: FileShown[] }).files)).toEqual({ ok: true, id });
    expect(inLast()).toEqual(["logo.png"]);
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(p.repo.has("web/logo.png")).toBe(false);
    expect(p.repo.git("status", "--porcelain", "logo.png")).toBe("");

    expect(await p.act("build-now", { id, without: ["no-tests"] })).toEqual({ ok: true, id });
    await vi.waitFor(async () => {
      const now = await p.request(id);
      if (now.stage !== "trying") throw new Error(JSON.stringify([now, p.runRecords().map((r) => [r.status, r.error])]));
    }, { timeout: 80_000, interval: 250 });
    expect(p.repo.git("show", "HEAD:web/logo.png")).toBe(readFileSync(p.repo.at("logo.png"), "utf-8"));
  }, 240_000);
});
