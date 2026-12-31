/**
 * `POST /api/app/act/<name>` over a plan on disk, with a stand-in for the
 * model: what each act answers, what it leaves in the plan, and what the
 * state answer shows right after.
 *
 * @see src/server/app/routes-app-act.ts
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { ClaudeClientError } from "@n-dx/llm-client";
import type { CompletionRequest, LLMClient } from "@n-dx/llm-client";
import type { ActReply, AppNode, AppState } from "../../../src/shared/index.js";
import type { ServerContext } from "../../../src/server/types.js";
import { dropAppGroups } from "../../../src/server/app/app-groups.js";
import { handleAppActRoute, type AppActOptions } from "../../../src/server/app/routes-app-act.js";
import { handleAppStateRoute } from "../../../src/server/app/routes-app-state.js";
import { readDashboardUsage } from "../../../src/server/dashboard-usage.js";
import { withPrdModelTransaction } from "../../../src/server/rex-gateway.js";
import { refreshPRDCache } from "../../../src/server/start.js";
import { removeTestDir, startRouteTestServer, type RouteTestServer } from "../../helpers/server-route-test-support.js";

// rex caches the actor for the process; pin it here.
vi.mock("../../../src/server/rex-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveActor: vi.fn(async () => "Ann Lee <ann@shop.io>"),
}));

const FIXTURE = resolve(__dirname, "../../../../rex/tests/fixtures/v2-tree");
const AREA = "a0000000-0000-4000-8000-000000000001";
const CHANGE = "c0000000-0000-4000-8000-000000000001";
const SAID = "Let people pay with a gift card";
const DRAFT = {
  label: "Gift cards at checkout", plain: "Customers can use a gift card.",
  done: ["A code takes its value off"], plan: ["Store the codes", "Accept a code"],
};
/** What the model sends: it calls the steps "steps" and a part by its short id. */
const DRAFTED = JSON.stringify({ of: "draft", label: DRAFT.label, plain: DRAFT.plain, done: DRAFT.done, steps: DRAFT.plan, part: "P1" });

let dir: string;
let rexDir: string;
let ctx: ServerContext;
let options: AppActOptions;
let started: RouteTestServer;
let asked: CompletionRequest[];
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "app-act-route-"));
  rexDir = join(dir, ".rex");
  cpSync(FIXTURE, rexDir, { recursive: true });
  await refreshPRDCache(rexDir);
  ctx = { projectDir: dir, svDir: join(dir, ".sourcevision"), rexDir, dev: false };
  asked = [];
  options = {};
  model(async () => DRAFTED);
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  started = await startRouteTestServer(async (req, res) =>
    await handleAppStateRoute(req, res, ctx) || await handleAppActRoute(req, res, ctx, options));
});

afterEach(async () => {
  warn.mockRestore();
  await started.close();
  dropAppGroups(ctx);
  await removeTestDir(dir);
});

function model(answer: () => Promise<string>, timeoutMs?: number): void {
  const client = {
    complete: async (request: CompletionRequest) => {
      asked.push(request);
      return { text: await answer(), tokenUsage: { input: 10, output: 5 } };
    },
  } as unknown as LLMClient;
  options.model = { createClient: () => client, ...(timeoutMs ? { timeoutMs } : {}) };
}

async function act(name: string, args: unknown): Promise<{ status: number; reply: ActReply }> {
  const res = await fetch(`${started.baseUrl}/api/app/act/${name}`, { method: "POST", body: JSON.stringify(args) });
  return { status: res.status, reply: (await res.json()) as ActReply };
}
const state = async (): Promise<AppState> => (await fetch(`${started.baseUrl}/api/app/state`)).json() as Promise<AppState>;
const request = async (id: string): Promise<AppNode> => (await state()).nodes.find((n) => n.id === id)!;
const idOf = (reply: ActReply): string => {
  if (!reply.ok || !reply.id) throw new Error(`Not done: ${JSON.stringify(reply)}`);
  return reply.id;
};

/** Every file of the plan with its text. */
function planOnDisk(): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (at: string): void => {
    for (const name of readdirSync(at)) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[path] = readFileSync(path, "utf-8");
    }
  };
  walk(join(rexDir, "product"));
  walk(join(rexDir, "changes"));
  return files;
}

describe("read", () => {
  it("makes a clear request a draft and saves nothing", async () => {
    const before = planOnDisk();
    const { status, reply } = await act("read", { said: SAID });
    expect(status).toBe(200);
    expect(reply).toEqual({ ok: true, reading: { of: "draft", draft: { ...DRAFT, part: AREA } } });
    expect(planOnDisk()).toEqual(before);
  });

  it("asks one question about a vague one, and makes a draft of the answer", async () => {
    model(async () => JSON.stringify({ of: "question", ask: "Which page?", why: "Each is built differently.", picks: ["Home"] }));
    expect((await act("read", { said: "Make it nicer" })).reply).toEqual({
      ok: true, reading: { of: "asking", asking: { ask: "Which page?", why: "Each is built differently.", picks: ["Home"] } },
    });
    model(async () => DRAFTED);
    expect((await act("read", { said: "Make it nicer", answer: "Home" })).reply).toMatchObject({ reading: { of: "draft" } });
    expect(asked[1]!.prompt).toContain('"theyAlsoAnswered":"Home"');
  });

  it("makes one light call with no tools, in an empty folder, and records what it used", async () => {
    await act("read", { said: SAID });
    expect(asked).toHaveLength(1);
    const { model: used, cliFlags, cwd, prompt } = asked[0]!;
    expect(used).toContain("haiku");
    expect(cliFlags!.slice(cliFlags!.indexOf("--tools"), cliFlags!.indexOf("--tools") + 2)).toEqual(["--tools", ""]);
    expect(cwd).not.toContain(dir);
    expect(existsSync(cwd!)).toBe(false);
    expect(prompt).toContain("Add Apple Pay");
    expect(readDashboardUsage(dir)).toMatchObject([
      { command: "app-read", inputTokens: 10, outputTokens: 5, calls: 1, outcome: "success" },
    ]);
  });

  it("gives a Codex call a read-only policy, no shell and none of Claude's flags", async () => {
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "codex" } }));
    await act("read", { said: SAID });
    expect(asked[0]!.cliFlags).toContain("features.shell_tool=false");
    expect(asked[0]!.cliFlags).not.toContain("--tools");
    expect(asked[0]!.policy).toMatchObject({ sandbox: "read-only", networkAccess: false, writableRoots: [] });
  });

  describe("with servers in the person's own Codex settings", () => {
    const useCodex = (settings: string): void => {
      writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "codex" } }));
      writeFileSync(join(dir, "config.toml"), settings);
      vi.stubEnv("CODEX_HOME", dir);
    };
    afterEach(() => { vi.unstubAllEnvs(); });

    it("turns each of them off for the call, and what plugins and images would bring", async () => {
      useCodex('model_provider = "own"\n[mcp_servers.files]\ncommand = "npx"\n[mcp_servers.web-search]\nurl = "https://mcp.example"\n');
      await act("read", { said: SAID });
      for (const off of ["mcp_servers.files.enabled", "mcp_servers.web-search.enabled", "features.plugins", "features.view_image"]) {
        expect(asked[0]!.cliFlags).toContain(`${off}=false`);
      }
    });

    it.each([
      ["one whose name can't be given to Codex", '[mcp_servers."my files"]\ncommand = "npx"\n'],
      ["settings that can't be read", "[mcp_servers.files\n"],
    ])("asks the model nothing with %s, and asks the person instead", async (_, settings) => {
      useCodex(settings);
      const { status, reply } = await act("read", { said: SAID });
      expect(status).toBe(200);
      expect(reply).toMatchObject({ ok: true, reading: { of: "asking" } });
      expect(asked).toHaveLength(0);
    });
  });

  it.each<[string, () => void]>([
    ["nonsense", () => model(async () => "I would rather not.")],
    ["a failure", () => model(async () => { throw new ClaudeClientError("not signed in", "auth", false); })],
    ["a timeout", () => model(() => new Promise(() => {}), 20)],
    ["no model at all", () => { options.model = { createClient: () => { throw new Error("no command found"); } }; }],
  ])("ends in a question after %s, not an error and not an echo", async (_, arrange) => {
    arrange();
    const { status, reply } = await act("read", { said: SAID });
    expect(status).toBe(200);
    expect(reply).toMatchObject({
      ok: true, reading: { of: "asking", asking: { ask: "What would be different when it's done?", picks: [] } },
    });
    expect(JSON.stringify(reply)).not.toContain("gift card");
  });
});

describe("save", () => {
  it("adds one request with its finish line and steps, and the next state answer shows it", async () => {
    const before = await state();
    const { status, reply } = await act("save", { said: SAID, draft: { ...DRAFT, part: AREA } });
    expect(status).toBe(200);
    const id = idOf(reply);

    const after = await state();
    expect(after.version).not.toBe(before.version);
    expect(after.nodes.filter((n) => n.kind === "request")).toHaveLength(2);
    expect(after.nodes.find((n) => n.id === id)).toMatchObject({
      label: DRAFT.label, said: SAID, plain: DRAFT.plain, done: DRAFT.done[0], stage: "ready", size: 2,
    });
    expect(after.edges).toContainEqual({ kind: "about", from: id, to: AREA });
    const steps = after.edges.filter((e) => e.kind === "step-of" && e.to === id).map((e) => after.nodes.find((n) => n.id === e.from)!);
    // "Accept a code" comes first by name, and second as it is built.
    expect(steps.sort((a, b) => Number(a.order) - Number(b.order)).map((s) => s.label)).toEqual(DRAFT.plan);
    expect(JSON.stringify(Object.values(planOnDisk()))).not.toContain("run:");
  });

  it("gives the same state from the copy it replaced as from the files", async () => {
    await act("save", { said: SAID, draft: DRAFT });
    const { version } = await state();
    await refreshPRDCache(rexDir);
    expect((await state()).version).toBe(version);
  });

  it("leaves a request with no clear part to be sorted, and sort-into places it", async () => {
    const id = idOf((await act("save", { said: SAID, draft: DRAFT })).reply);
    const about = async () => (await state()).edges.filter((e) => e.kind === "about" && e.from === id);
    expect(await about()).toEqual([]);
    expect(existsSync(join(rexDir, "changes", "inbox"))).toBe(true);
    expect((await act("sort-into", { id, part: AREA })).reply).toEqual({ ok: true, id });
    expect(await about()).toEqual([{ kind: "about", from: id, to: AREA }]);
  });

  it("saves nothing when asked to build while this server can't, and offers to save it without", async () => {
    const { status, reply } = await act("save", { said: SAID, draft: DRAFT, build: true });
    expect(status).toBe(409);
    expect(reply).toMatchObject({ ok: false, ways: [{ act: "save", args: { said: SAID, draft: DRAFT } }, { open: "/pending" }] });
    expect((await state()).nodes.filter((n) => n.kind === "request")).toHaveLength(1);
    expect((await state()).can).not.toContain("build-now");
  });

  it("tells the open dashboards, and logs it", async () => {
    const broadcast = vi.fn();
    options.broadcast = broadcast;
    const id = idOf((await act("save", { said: SAID, draft: DRAFT })).reply);
    expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: "rex:prd-changed" }));
    expect(readFileSync(join(rexDir, "execution-log.jsonl"), "utf-8")).toContain(id);
  });
});

describe("agree and build-sooner", () => {
  it("edit the request that is there", async () => {
    expect((await act("agree", { id: CHANGE, done: ["A phone can pay"] })).reply).toEqual({ ok: true, id: CHANGE });
    expect((await request(CHANGE)).done).toBe("A phone can pay");

    const id = idOf((await act("save", { said: SAID, draft: { ...DRAFT, part: AREA } })).reply);
    expect((await request(id)).order).toBe(1);
    expect((await act("build-sooner", { id })).reply).toEqual({ ok: true, id });
    expect((await request(id)).order).toBe(0);
  });
});

describe("a refused act", () => {
  it.each<[string, string, unknown]>([
    ["no words", "read", { said: "   " }],
    ["words that are not text", "read", { said: 4 }],
    ["a draft with no finish line", "save", { said: SAID, draft: { ...DRAFT, done: [] } }],
    ["no draft", "save", { said: SAID }],
    ["a key nobody declared", "save", { said: SAID, draft: DRAFT, run: { model: "opus" } }],
    ["nothing agreed", "agree", { id: CHANGE }],
    ["no part", "sort-into", { id: CHANGE }],
    ["no request", "build-sooner", {}],
    ["a list", "build-sooner", [CHANGE]],
  ])("says so in a sentence for %s, and changes nothing", async (_, name, args) => {
    const before = planOnDisk();
    const { status, reply } = await act(name, args);
    expect(status).toBe(400);
    expect(reply).toMatchObject({ ok: false, said: expect.stringMatching(/^[A-Z].*\.$/) });
    expect(planOnDisk()).toEqual(before);
    expect(asked).toHaveLength(0);
  });

  it("says when a request is gone, or an act is not one this server has", async () => {
    expect(await act("agree", { id: "gone", done: ["x"] })).toMatchObject({
      status: 404, reply: { ok: false, said: "This request is not in the plan anymore.", ways: [{ open: "/pending" }] },
    });
    for (const name of ["keep", "toString", "__proto__", "save/x", ""]) expect((await act(name, {})).status).toBe(404);
  });

  it("says a build is using the plan while one holds it, and the way on works afterward", async () => {
    options.lock = { acquireTimeoutMs: 30 };
    const args = { said: SAID, draft: DRAFT };
    let letGo!: () => void;
    const holding = new Promise<void>((done) => { letGo = done; });
    let held!: () => void;
    const isHeld = new Promise<void>((done) => { held = done; });
    const run = withPrdModelTransaction(rexDir, async ({ tree }) => {
      held();
      await holding;
      return { tree, result: null };
    });
    await isHeld;
    const { status, reply } = await act("save", args);
    letGo();
    await run;

    expect(status).toBe(409);
    expect(reply).toEqual({
      ok: false, needs: "busy", said: "A build is using this project's plan right now.", ways: [{ label: "Try again", act: "save", args }],
    });
    expect((await state()).nodes.filter((n) => n.kind === "request")).toHaveLength(1);
    expect((await act("save", args)).reply.ok).toBe(true);
  });

  it("has a way on when the project has no plan this server can use", async () => {
    rmSync(rexDir, { recursive: true });
    expect(await act("read", { said: SAID })).toMatchObject({
      status: 409, reply: { ok: false, said: "This project has no plan yet.", ways: [{ open: "/about" }] },
    });
    mkdirSync(join(rexDir, "prd_tree"), { recursive: true });
    expect((await act("save", { said: SAID, draft: DRAFT })).reply).toMatchObject({ ok: false, ways: [{ open: "/about" }] });
    expect((await state()).can).toEqual([]);
  });

  it("leaves every other method to the next route", async () => {
    expect((await fetch(`${started.baseUrl}/api/app/act/read`)).status).toBe(404);
  });
});
