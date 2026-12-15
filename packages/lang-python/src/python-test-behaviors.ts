/**
 * Test-behaviour rules over the Python pack: calls that start a process, open
 * a listening port, make a network call, sleep on a real timer or read the
 * real time, as lang-kit `TestBehaviorFact`s made by `matchTestBehavior`.
 *
 * Read by the `python-clients` framework (`python-clients.ts`) when
 * `testBehaviors` is wanted, through the same resolution as its outbound
 * rules (`python-calls.ts`): a callee is qualified through the file's imports,
 * aliases included (`import subprocess as sp`, `from time import sleep as
 * nap`), unless the call's scope binds its first name otherwise, and a
 * receiver is typed when every binding of it in its scope is one
 * constructor's call. Rules (keys of {@link PYTHON_TEST_BEHAVIOR_PROVENANCE}):
 *
 * - `subprocess` (spawn): `subprocess.run/call/check_call/check_output/Popen/getoutput/getstatusoutput`.
 * - `os-process` (spawn): `os.system`, `os.popen`, `os.spawn*` and `os.posix_spawn[p]`.
 * - `asyncio-subprocess` (spawn): `asyncio.create_subprocess_exec/shell`.
 * - `socket` (bind, network): `bind` on a `socket.socket(…)`; any `.listen(…)`;
 *   `socket.create_connection`.
 * - `http-server` (bind): `http.server.HTTPServer`/`ThreadingHTTPServer`.
 * - `socketserver` (bind): its `…Server` classes.
 * - `uvicorn` (bind): `uvicorn.run`.
 * - `requests`, `httpx` (network): the module's `get/post/put/patch/delete/head/options/request`
 *   (httpx also `stream`), and the same methods on a `requests.Session()` or an
 *   `httpx.Client()`/`AsyncClient()`. A client given `app=` or an in-process
 *   `transport=` (`ASGITransport`, `WSGITransport`, `MockTransport`) never
 *   leaves the process and is not one; `TestClient` is not an httpx name.
 * - `urllib` (network): `urllib.request.urlopen`; `http-client` (network):
 *   `http.client.HTTPConnection`/`HTTPSConnection`.
 * - `time` (sleep, wall-clock): `time.sleep`; `time.time`, `time.monotonic`.
 * - `asyncio-sleep` (sleep): an awaited `asyncio.sleep`.
 * - `datetime` (wall-clock): `datetime.datetime.now`/`utcnow`.
 *
 * A sleep whose delay is a literal zero only yields and is not reported. The
 * delay is read only when the callee is written `sleep` (the query captures
 * arguments by name), so an aliased sleep of zero is still reported. Each
 * fact's `module` is the module the callee resolves to (`subprocess`,
 * `http.server`); a `.listen` on a receiver the rules cannot type has none.
 * Mocks are not read: a pack fact is never marked mocked.
 *
 * @module lang-python/python-test-behaviors
 */

import {
  matchTestBehavior,
  type TestBehaviorFact,
  type TestBehaviorPattern,
  type TestBehaviorPatternTable,
} from "@n-dx/lang-kit";
import type { PackSourceFile, RuleProvenance } from "@n-dx/lang-runtime";
import { distinct, PREFIX, PYTHON_CLIENTS_QUERY, resolvePythonCalls, spanKey, type ClientTypes } from "./python-calls.js";
import { argument, type WebCall } from "./python-web.js";

// ── Provenance ──────────────────────────────────────────────────────────────

const rule = (verifiedAgainst: readonly string[], source: string): RuleProvenance => ({ verifiedAgainst, verifiedOn: "2026-12-15", source });
const stdlib = (page: string): RuleProvenance => rule(["Python 3.13"], `https://docs.python.org/3.13/library/${page}`);

export const PYTHON_TEST_BEHAVIOR_PROVENANCE: Readonly<Record<string, RuleProvenance>> = {
  subprocess: stdlib("subprocess.html"),
  "os-process": stdlib("os.html#process-management"),
  "asyncio-subprocess": stdlib("asyncio-subprocess.html"),
  socket: stdlib("socket.html"),
  "http-server": stdlib("http.server.html"),
  socketserver: stdlib("socketserver.html"),
  uvicorn: rule(["uvicorn 0.32"], "https://www.uvicorn.org/deployment/#running-programmatically"),
  // `app=` was replaced by `transport=ASGITransport(app=…)` in httpx 0.28; both stay in process.
  "httpx-in-process": rule(["httpx 0.27", "httpx 0.28"], "https://www.python-httpx.org/advanced/transports/"),
  "http-client": stdlib("http.client.html"),
  time: stdlib("time.html"),
  "asyncio-sleep": stdlib("asyncio-task.html#sleeping"),
  datetime: stdlib("datetime.html#datetime.datetime.now"),
};

// ── Patterns ────────────────────────────────────────────────────────────────

/** The types a receiver can be: what `bind`, `get` and friends are read on. */
const SOCKET = "socket.socket";
const REQUESTS_SESSION = "requests.Session";
const HTTPX_CLIENT = "httpx.Client";

const CONSTRUCTED: ReadonlyMap<string, string> = new Map([
  [SOCKET, SOCKET],
  [REQUESTS_SESSION, REQUESTS_SESSION],
  [HTTPX_CLIENT, HTTPX_CLIENT],
  ["httpx.AsyncClient", HTTPX_CLIENT],
]);

/** Transports that answer in process: a client built on one makes no network call. */
const IN_PROCESS_TRANSPORT = /(?:^|\.)(?:ASGITransport|WSGITransport|MockTransport)\s*\(/;

const TYPES: ClientTypes = {
  constructed(name, call) {
    const type = CONSTRUCTED.get(name);
    if (type !== HTTPX_CLIENT) return type;
    const transport = call.keywords.get("transport");
    return call.keywords.has("app") || (transport !== undefined && IN_PROCESS_TRANSPORT.test(transport.text)) ? undefined : type;
  },
};

const HTTP_METHODS = ["get", "post", "put", "patch", "delete", "head", "options", "request"] as const;
const SOCKETSERVER_CLASSES = ["TCP", "UDP", "UnixStream", "UnixDatagram"].flatMap((base) =>
  ["", "Threading", "Forking"].map((mixin) => `${mixin}${base}Server`),
);

const on = (kind: TestBehaviorPattern["kind"], module: string, callees: readonly string[]): TestBehaviorPattern[] =>
  callees.map((callee) => ({ kind, module, callee }));

/**
 * In match order. A receiver typed by {@link CONSTRUCTED} is read as its type's
 * name then the method (`socket.bind` in module `socket`).
 */
const PATTERNS: readonly TestBehaviorPattern[] = [
  ...on("spawn", "subprocess", ["run", "call", "check_call", "check_output", "Popen", "getoutput", "getstatusoutput"]),
  ...on("spawn", "os", [
    "system", "popen", "posix_spawn", "posix_spawnp",
    ...["l", "le", "lp", "lpe", "v", "ve", "vp", "vpe"].map((suffix) => `spawn${suffix}`),
  ]),
  ...on("spawn", "asyncio", ["create_subprocess_exec", "create_subprocess_shell"]),
  { kind: "bind", module: "socket", callee: "socket.bind" },
  ...on("bind", "http.server", ["HTTPServer", "ThreadingHTTPServer"]),
  ...on("bind", "socketserver", SOCKETSERVER_CLASSES),
  { kind: "bind", module: "uvicorn", callee: "run" },
  ...on("network", "requests", [...HTTP_METHODS, ...HTTP_METHODS.map((m) => `Session.${m}`)]),
  ...on("network", "httpx", [...HTTP_METHODS, "stream", ...[...HTTP_METHODS, "stream", "send"].map((m) => `Client.${m}`)]),
  { kind: "network", module: "urllib.request", callee: "urlopen" },
  ...on("network", "http.client", ["HTTPConnection", "HTTPSConnection"]),
  { kind: "network", module: "socket", callee: "create_connection" },
  { kind: "sleep", module: "time", callee: "sleep" },
  { kind: "sleep", module: "asyncio", callee: "sleep", awaited: true },
  ...on("wall-clock", "time", ["time", "monotonic"]),
  ...on("wall-clock", "datetime", ["datetime.now", "datetime.utcnow"]),
  // Any listening socket or server, whatever made it.
  { kind: "bind", callee: ".listen" },
];

/** Pack facts carry no mocks or fake clocks: the table's lists are for a consumer that parses the language itself. */
const TABLE: TestBehaviorPatternTable = { patterns: PATTERNS, mockCalls: [], fakeTimerCalls: [] };

/** The pattern modules, longest first, so `http.server.HTTPServer` is read in `http.server`, not `http`. */
const MODULES: readonly string[] = [...new Set(PATTERNS.flatMap((p) => (p.module === undefined ? [] : [p.module])))].sort(
  (a, b) => b.length - a.length,
);

/** The callee names the query must capture arguments for: sleeps' delays and httpx clients' `app=` and `transport=`. */
export const PYTHON_TEST_BEHAVIOR_ARGUMENT_CALLEES: readonly string[] = ["sleep", "Client", "AsyncClient"];
/** The constructor names the query must capture assignments of: each {@link CONSTRUCTED} name's last part. */
export const PYTHON_TEST_BEHAVIOR_CONSTRUCTORS: readonly string[] = [...new Set([...CONSTRUCTED.keys()].map((name) => name.split(".").at(-1)!))];

// ── One file ────────────────────────────────────────────────────────────────

/** A literal zero: `0`, `0.0`, `.0`, `0.`. */
const ZERO = /^(?:0+\.?0*|\.0+)$/;

/** True when a sleep's delay is a literal zero, which only yields. */
const zeroDelay = (call: WebCall): boolean => {
  // `time.sleep(secs)` is positional-only; `asyncio.sleep(delay)` also takes it by name.
  const delay = argument(call, 0, "delay");
  return delay !== undefined && ZERO.test(delay.text.trim());
};

/** One parsed file's test behaviours, in source order; its captures must include the `python-clients` query's. */
export function readPythonTestBehaviors(file: PackSourceFile): TestBehaviorFact[] {
  const { web, callScopes, qualify, typeOf } = resolvePythonCalls(file, TYPES);
  const awaited = new Set(distinct(file.captures[PYTHON_CLIENTS_QUERY] ?? [], `${PREFIX}.awaited`).map(spanKey));
  const facts: TestBehaviorFact[] = [];
  web.calls.forEach((call, i) => {
    const scope = callScopes[i]!;
    const written = call.receiver === undefined ? call.callee : `${call.receiver}.${call.callee}`;
    const receiver = call.receiverNode === undefined ? undefined : typeOf(call.receiverNode, scope);
    const qualified = receiver === undefined ? qualify(written, scope) : `${receiver}.${call.callee}`;
    const module = qualified === undefined ? undefined : MODULES.find((m) => qualified.startsWith(`${m}.`));
    const fact = matchTestBehavior(TABLE, {
      line: call.invocation.start.line,
      callee: written,
      ...(module === undefined ? {} : { module, resolvedName: qualified!.slice(module.length + 1) }),
      awaited: awaited.has(spanKey(call.invocation)),
      argumentCount: call.arity,
    });
    if (fact === undefined || (fact.kind === "sleep" && zeroDelay(call))) return;
    facts.push(fact);
  });
  return facts.sort((a, b) => a.line - b.line);
}
