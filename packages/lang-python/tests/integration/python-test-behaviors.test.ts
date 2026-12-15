/**
 * The test-behaviour rules (`src/python-test-behaviors.ts`) over their
 * fixture project (`tests/fixtures/python-test-behaviors`): each kind, import
 * aliases, in-process httpx clients, zero sleeps and shadowed names, and how
 * the pack entry reads them only when test behaviours are wanted.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TEST_BEHAVIOR_KINDS, type FactKind, type FileFacts, type TestBehaviorFact } from "@n-dx/lang-kit";
import { listFixtureFiles, skipUnlessGrammar } from "@n-dx/lang-runtime";

import { pack } from "../../src/pack.js";
import { PYTHON_CLIENT_CALLEES, PYTHON_CLIENT_CONSTRUCTORS, pythonClients } from "../../src/python-clients.js";
import { pythonGrammarPath, pythonPack } from "../../src/python-pack.js";
import { PYTHON_TEST_BEHAVIOR_ARGUMENT_CALLEES, PYTHON_TEST_BEHAVIOR_CONSTRUCTORS } from "../../src/python-test-behaviors.js";
import { PACK_FIXTURE_ROOT } from "../helpers/pack-fixtures.js";

type Ctx = Parameters<typeof skipUnlessGrammar>[0];

const FIXTURE = join(PACK_FIXTURE_ROOT, "..", "python-test-behaviors");

async function analyze(ctx: Ctx, kinds: readonly FactKind[] = ["testBehaviors"]) {
  skipUnlessGrammar(ctx, pythonGrammarPath());
  return pack.analyzeProject({ projectDir: FIXTURE, files: listFixtureFiles(FIXTURE, [".py"]), kinds });
}

/** `line kind callee module[ awaited]`. */
const behavior = (b: TestBehaviorFact): string => `${b.line} ${b.kind} ${b.callee} ${b.module ?? "-"}${b.awaited ? " awaited" : ""}`;
const behaviorsOf = (facts: readonly FileFacts[], file: string): string[] | undefined =>
  facts.find((f) => f.path === file)?.testBehaviors?.map(behavior);

describe("Python test behaviours", () => {
  it("reads spawn, bind, network, sleep and wall-clock calls", async (ctx) => {
    const { facts, notices } = await analyze(ctx);
    expect(notices).toBeUndefined();
    expect(behaviorsOf(facts, "tests/unit/test_behaviors.py")).toEqual([
      "18 spawn subprocess.run subprocess",
      "19 spawn subprocess.check_output subprocess",
      "20 spawn subprocess.Popen subprocess",
      "21 spawn os.system os",
      "22 spawn os.popen os",
      "23 spawn os.spawnv os",
      "27 spawn asyncio.create_subprocess_exec asyncio awaited",
      // A bound socket's bind and listen; servers bind when made.
      "32 bind sock.bind socket",
      "33 bind sock.listen socket",
      "34 bind HTTPServer http.server",
      "35 bind ThreadingHTTPServer http.server",
      "36 bind socketserver.TCPServer socketserver",
      "37 bind uvicorn.run uvicorn",
      "41 network requests.get requests",
      "43 network session.post requests",
      "44 network httpx.get httpx",
      "46 network client.get httpx",
      "47 network urllib.request.urlopen urllib.request",
      "48 network http.client.HTTPConnection http.client",
      "49 network socket.create_connection socket",
      // Not reported: httpx clients on an app or an in-process transport (lines 53–56).
      // A zero sleep only yields; an asyncio.sleep not awaited does not wait (lines 61, 63, 64).
      "60 sleep time.sleep time",
      "62 sleep asyncio.sleep asyncio awaited",
      "68 wall-clock time.time time",
      "69 wall-clock time.monotonic time",
      "70 wall-clock datetime.datetime.now datetime",
      "71 wall-clock datetime.datetime.utcnow datetime",
      // Not reported: `time` is a parameter, not the module (line 75).
    ]);
  });

  it("follows import aliases", async (ctx) => {
    const { facts } = await analyze(ctx);
    expect(behaviorsOf(facts, "tests/unit/test_aliases.py")).toEqual([
      "10 spawn sp.run subprocess",
      "11 spawn sh subprocess",
      "12 sleep nap asyncio awaited",
      "13 wall-clock clock time",
      "14 wall-clock datetime.now datetime",
      "15 wall-clock dt.utcnow datetime",
    ]);
  });

  it("covers every kind lang-kit defines", async (ctx) => {
    const { facts } = await analyze(ctx);
    const kinds = new Set(facts.flatMap((f) => f.testBehaviors ?? []).map((b) => b.kind));
    expect([...kinds].sort()).toEqual([...TEST_BEHAVIOR_KINDS].sort());
  });

  it("reads them only when test behaviours are wanted", async (ctx) => {
    const outbound = await analyze(ctx, ["outboundCalls"]);
    expect(outbound.facts.every((f) => f.testBehaviors === undefined && Array.isArray(f.outboundCalls))).toBe(true);
    const behaviors = await analyze(ctx, ["testBehaviors"]);
    expect(behaviors.facts.every((f) => Array.isArray(f.testBehaviors) && f.outboundCalls === undefined)).toBe(true);
  });
});

describe("the python-clients framework's test behaviours", () => {
  it("are listed by the Python pack and the framework, with provenance", () => {
    expect(pythonPack.produces).toContain("testBehaviors");
    expect(pythonClients.produces).toContain("testBehaviors");
    expect(Object.keys(pythonClients.provenance)).toEqual(expect.arrayContaining(["subprocess", "socket", "time", "datetime"]));
  });

  it("capture arguments and constructors for exactly the names both rule sets read", () => {
    const query = readFileSync(pythonClients.queries[0]!.path, "utf-8");
    const alternatives = (anchor: string): string[] =>
      [...query.matchAll(new RegExp(`#match\\? ${anchor} "\\(\\^\\|\\[\\.\\]\\)\\(([^)]*)\\)\\$"`, "g"))].map((m) => m[1]!);
    const sorted = (names: readonly string[]): string[] => [...new Set(names)].sort();
    const callees = alternatives("@_function");
    expect(callees.length).toBeGreaterThan(0);
    for (const list of callees) expect(sorted(list.split("|"))).toEqual(sorted([...PYTHON_CLIENT_CALLEES, ...PYTHON_TEST_BEHAVIOR_ARGUMENT_CALLEES]));
    const constructors = alternatives("@_constructor");
    expect(constructors.length).toBeGreaterThan(0);
    for (const list of constructors) expect(sorted(list.split("|"))).toEqual(sorted([...PYTHON_CLIENT_CONSTRUCTORS, ...PYTHON_TEST_BEHAVIOR_CONSTRUCTORS]));
  });
});
