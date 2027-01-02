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
import { applyChange, loadPrdModel, withPrdModelTransaction } from "../../../src/server/rex-gateway.js";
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
  done: ["A code takes its value off"], plan: ["Store the codes", "Accept a code"], fix: false,
};
/** What the model sends: it calls the steps "steps" and a part by its short id. */
const DRAFTED = JSON.stringify({ of: "draft", label: DRAFT.label, plain: DRAFT.plain, done: DRAFT.done, steps: DRAFT.plan, part: "P1", fix: false });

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

/** Makes `question` the open one of {@link CHANGE}, as somebody else editing the plan would. `seen` once the server noticed. */
async function ask(question: string, { seen = true } = {}): Promise<void> {
  await withPrdModelTransaction(rexDir, ({ tree }) => {
    const next = structuredClone(tree);
    next.changes.find((c) => c.id === CHANGE)!.question = question;
    return { tree: next, result: null };
  });
  if (seen) await refreshPRDCache(rexDir);
}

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
    expect(asked[1]!.prompt).toContain('"theyAnswered":"Home"');
  });

  it("asks nothing more after two answers, and every way on takes all of them along", async () => {
    model(async () => JSON.stringify({ of: "question", ask: "Which page do you mean?", why: "It matters.", picks: [] }));
    const args = {
      said: "Make it nicer", before: [{ question: "Which page?", answer: "You know" }], question: "Which one is that?", answer: "The usual",
    };
    const { status, reply } = await act("read", args);
    expect(status).toBe(409);
    if (reply.ok) throw new Error("It was not refused");
    expect(reply.ways).toEqual([{ label: "Try again", act: "read", args }, { label: "Save it as it is", act: "save", args }]);

    model(async () => JSON.stringify({ ...JSON.parse(DRAFTED), assumed: "You mean the first page." }));
    const { reply: again } = await act("read", args);
    if (!again.ok || again.reading?.of !== "draft") throw new Error("It did not draft");
    expect(again.reading.draft.assumed).toBe("You mean the first page.");
    idOf((await act("save", { ...args, draft: again.reading.draft })).reply);
    const saved = Object.values(planOnDisk()).find((text) => text.includes("Make it nicer"));
    for (const words of ["You know", "Which one is that?", "says otherwise: You mean the first page."]) expect(saved).toContain(words);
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

  it("does not ask the same question again when there is still no answer from the model", async () => {
    model(async () => "I would rather not.");
    const { reply: first } = await act("read", { said: SAID });
    if (!first.ok || first.reading?.of !== "asking") throw new Error("It did not ask");
    const args = { said: SAID, question: first.reading.asking.ask, answer: "A card can pay" };
    const { status, reply } = await act("read", args);
    expect(status).toBe(409);
    expect(reply).toEqual({
      ok: false, said: "This could not be read just now. You can save what you typed as it is, and agree on the details later.",
      ways: [{ label: "Try again", act: "read", args }, { label: "Save it as it is", act: "save", args }],
    });
  });

  it("says plainly when the AI can't be kept to the text here, and saves it as it is", async () => {
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "codex" } }));
    writeFileSync(join(dir, "AGENTS.md"), "Always be brief.");
    vi.stubEnv("CODEX_HOME", dir);
    const { status, reply } = await act("read", { said: SAID }).finally(() => vi.unstubAllEnvs());
    expect(asked).toHaveLength(0);
    expect(status).toBe(409);
    expect(reply).toEqual({
      ok: false, said: "Codex can't read requests on this computer yet. You can save what you typed as it is, and agree on the details later.",
      ways: [{ label: "Save it as it is", act: "save", args: { said: SAID } }, { label: "See pending work", open: "/pending" }],
    });

    if (reply.ok || !("act" in reply.ways[0]!)) throw new Error("There is no way on");
    const id = idOf((await act(reply.ways[0].act, reply.ways[0].args)).reply);
    const saved = await request(id);
    expect(saved).toMatchObject({ label: SAID, said: SAID, stage: "idea" });
    expect(saved.done || undefined).toBeUndefined();
    expect((await act("agree", { id, done: ["A card can pay"] })).reply.ok).toBe(true);
    expect((await request(id)).stage).toBe("ready");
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

  it("asks whether it is new or a fix when nobody could tell, and either answer saves it once", async () => {
    const { fix: _, ...unsaid } = DRAFT;
    const args = {
      said: SAID, before: [{ question: "Which cards?", answer: "Ours" }], question: "Which are yours?", answer: "The blue ones",
      draft: { ...unsaid, part: AREA, assumed: "Only blue cards." },
    };
    const before = planOnDisk();
    const { status, reply } = await act("save", args);
    expect(status).toBe(409);
    expect(reply).toMatchObject({ ok: false, ways: [
      { label: "It's something new", act: "save", args: { ...args, draft: { ...args.draft, fix: false } } },
      { label: "It's a fix, sort it later", act: "save", args: { ...args, draft: { ...args.draft, fix: true } } },
    ] });
    expect(planOnDisk()).toEqual(before);
    if (reply.ok || !("act" in reply.ways[0]!)) throw new Error("There is no way on");
    const id = idOf((await act(reply.ways[0].act, reply.ways[0].args)).reply);
    expect((await state()).edges).toContainEqual({ kind: "about", from: id, to: AREA });
  });

  it.each([{ said: SAID }, { said: SAID, question: "Which cards?", answer: "Ours\n\nand theirs" }, { said: SAID, draft: { ...DRAFT, part: AREA } }])(
    "keeps one request when the button is pressed twice", async (args) => {
      const [first, second] = await Promise.all([act("save", args), act("save", args)]);
      const id = idOf(first.reply);
      expect(idOf(second.reply)).toBe(id);
      expect(idOf((await act("save", args)).reply)).toBe(id);
      expect((await state()).nodes.filter((n) => n.kind === "request")).toHaveLength(2);
    });

  it("sorts a fix by asking what it fixes, and every way on works", async () => {
    const id = idOf((await act("save", { said: "Dates look odd", draft: { ...DRAFT, label: "Dates look odd", plain: "Dates read well.", fix: true } })).reply);
    const { status, reply } = await act("sort-into", { id, part: AREA });
    expect(status).toBe(409);
    if (reply.ok || !("act" in reply.ways[0]!)) throw new Error("There is no way on");
    expect(reply.ways[0]!.args).toMatchObject({ id, part: AREA, fixes: expect.any(String) });
    expect((await act(reply.ways[0].act, reply.ways[0].args)).reply).toEqual({ ok: true, id });
    expect((await state()).edges).toContainEqual({ kind: "about", from: id, to: AREA });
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
    const idea = idOf((await act("save", { said: "Make it nicer" })).reply);
    expect((await act("agree", { id: idea, done: ["A phone can pay"] })).reply).toEqual({ ok: true, id: idea });
    expect((await request(idea)).done).toBe("A phone can pay");

    const id = idOf((await act("save", { said: SAID, draft: { ...DRAFT, part: AREA } })).reply);
    expect((await request(id)).order).toBe(1);
    expect((await act("build-sooner", { id })).reply).toEqual({ ok: true, id });
    expect((await request(id)).order).toBe(0);
  });

  it("saves an answer only under the question it was given to", async () => {
    // Longer than a line anybody types: the plan's own question is taken as it is.
    const open = `Which cards? ${"Say every one you mean. ".repeat(20)}`.trim();
    await ask(open);
    const question = (await request(CHANGE)).question;
    expect(question).toBe(open);

    await ask("Which shops?");
    const before = planOnDisk();
    expect(await act("agree", { id: CHANGE, question, answer: "Ours", done: ["A phone can pay"] })).toEqual({
      status: 409,
      reply: {
        ok: false, needs: "changed-since", said: "The question changed while you were answering, so nothing was saved.",
        ways: [{ label: "See the question", open: `/ask/${CHANGE}` }],
      },
    });
    expect(planOnDisk()).toEqual(before);

    await ask(open);
    expect((await act("agree", { id: CHANGE, question, answer: "Ours" })).reply).toEqual({ ok: true, id: CHANGE });
    expect(await request(CHANGE)).not.toHaveProperty("question");
  });

  it("shows the question that is open now right after refusing an answer to the one before", async () => {
    await ask("Which cards?");
    const { question } = await request(CHANGE);
    await ask("Which shops?", { seen: false });
    expect((await act("agree", { id: CHANGE, question, answer: "Ours" })).reply).toMatchObject({ ok: false, needs: "changed-since" });
    expect(await request(CHANGE)).toMatchObject({ question: "Which shops?" });
  });

  it("keep a question that was left for later through a reload, until it is answered", async () => {
    const id = idOf((await act("save", { said: SAID, question: "Which cards?" })).reply);
    // From the plan's files, as after a restart.
    await refreshPRDCache(rexDir);
    expect(await request(id)).toMatchObject({ stage: "idea", question: "Which cards?" });
    expect((await act("agree", { id, question: "Which cards?", answer: "Ours" })).reply).toEqual({ ok: true, id });
    expect(await request(id)).not.toHaveProperty("question");
  });

  it("refuse the second of two different answers and change nothing, and take the same one twice", async () => {
    const id = idOf((await act("save", { said: SAID, question: "Which cards?" })).reply);
    const settle: [string, object, object][] = [
      ["agree", { question: "Which cards?", answer: "Ours" }, { question: "Which cards?", answer: "Theirs" }],
      ["agree", { done: ["A phone can pay"] }, { done: ["A card can pay"] }],
      ["sort-into", { part: AREA, fix: false }, { part: AREA, fix: true }],
    ];
    for (const [name, first, other] of settle) {
      const twice = await Promise.all([act(name, { id, ...first }), act(name, { id, ...first })]);
      expect(twice.map(({ reply }) => reply)).toEqual([{ ok: true, id }, { ok: true, id }]);
      const before = planOnDisk();
      expect(await act(name, { id, ...other })).toMatchObject({ status: 409, reply: { ok: false, needs: "changed-since" } });
      expect(planOnDisk()).toEqual(before);
    }
  });

  it("give the same product whichever is settled first, once the request is applied", async () => {
    const products: unknown[] = [];
    for (const partFirst of [true, false]) {
      const home = join(dir, `order-${partFirst}`);
      cpSync(FIXTURE, home, { recursive: true });
      ctx.rexDir = home;
      dropAppGroups(ctx);
      await refreshPRDCache(home);
      const id = idOf((await act("save", { said: SAID })).reply);
      const settle: [string, object][] = [["sort-into", { id, part: AREA, fix: false }], ["agree", { id, done: ["A phone can pay"] }]];
      for (const [name, args] of partFirst ? settle : settle.reverse()) expect((await act(name, args)).reply.ok).toBe(true);
      await applyChange(home, id);
      const added = (await loadPrdModel(home)).tree.product.flatMap((area) => area.children ?? []).find((node) => node.title === SAID)!;
      const { type, title, statement, criteria } = added as typeof added & Record<string, unknown>;
      products.push({ type, title, statement, criteria });
    }
    expect(products[0]).toEqual(products[1]);
    expect(JSON.stringify(products[0])).toContain("A phone can pay");
  });
});

describe("a refused act", () => {
  it.each<[string, string, unknown]>([
    ["no words", "read", { said: "   " }],
    ["words that are not text", "read", { said: 4 }],
    ["an earlier answer with no words", "read", { said: SAID, before: [{ question: "Which cards?" }] }],
    ["more answers than anybody gives", "read", { said: SAID, before: Array(11).fill({ answer: "Ours" }) }],
    ["a draft with no finish line", "save", { said: SAID, draft: { ...DRAFT, done: [] } }],
    ["a fix that is neither yes nor no", "save", { said: SAID, draft: { ...DRAFT, fix: "unsure" } }],
    ["a key nobody declared", "save", { said: SAID, draft: DRAFT, run: { model: "opus" } }],
    ["nothing agreed", "agree", { id: CHANGE }],
    ["an answer without its question", "agree", { id: CHANGE, answer: "Ours" }],
    ["a question with no answer", "agree", { id: CHANGE, question: "Which cards?" }],
    ["an answer to an empty question", "agree", { id: CHANGE, question: " \n", answer: "Ours" }],
    ["a question with no answer beside a finish line", "agree", { id: CHANGE, question: "Which cards?", done: ["It pays"] }],
    ["one thing it fixes and all of them", "sort-into", { id: CHANGE, part: AREA, fixes: AREA, all: true }],
    ["no part", "sort-into", { id: CHANGE }],
    ["something new that fixes something", "sort-into", { id: CHANGE, part: AREA, fix: false, fixes: AREA }],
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
    for (const name of ["files-back", "files-fine"] as const) {
      expect(await act(name, { id: CHANGE })).toMatchObject({
        status: 404, reply: { ok: false, said: "This project's server can't do that yet." },
      });
      expect((await state()).can).not.toContain(name);
    }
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
