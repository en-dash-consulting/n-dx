/**
 * TypeScript / JavaScript language configuration.
 *
 * Values are extracted from the hardcoded constants that previously lived in
 * `inventory.ts`, `imports.ts`, `components.ts`, and `callgraph-findings.ts`.
 * This config is the **backward-compatible default** — when no language is
 * detected or when a project has `package.json`, SourceVision uses this config.
 *
 * @module lang-kit/typescript
 */

import type { TestBehaviorPatternTable } from "./pack-contract.js";
import type { LanguageConfig } from "./registry.js";

/**
 * Dependency, build-output and cache directories JS tooling writes. A PHP
 * site ships the same (a theme's `node_modules/`, `dist/`), so `phpConfig`
 * reuses this set.
 */
export const TYPESCRIPT_SKIP_DIRECTORIES: ReadonlySet<string> = new Set([
  "node_modules",
  "dist",
  "build",
  "__pycache__",
  ".react-router",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".cache",
  "coverage",
  ".output",
]);

/** Compiled and minified output; shared with `phpConfig` for the same reason. */
export const TYPESCRIPT_GENERATED_FILE_PATTERNS: readonly RegExp[] = [
  /\.d\.ts$/,
  /\.min\.js$/,
  /\.bundle\.js$/,
];

/**
 * Language config for TypeScript / JavaScript projects.
 *
 * `skipDirectories` and `configFilenames` match the current hardcoded values
 * in `inventory.ts` so that adopting the registry is a zero-diff change for
 * existing JS/TS projects.
 */
export const typescriptConfig: LanguageConfig = {
  id: "typescript",
  displayName: "TypeScript",

  extensions: new Set([
    ".ts", ".tsx", ".mts", ".cts",
    ".js", ".jsx", ".mjs", ".cjs",
  ]),

  parseableExtensions: new Set([
    ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
  ]),

  testFilePatterns: [
    /\.test\./,
    /\.spec\./,
    /__tests__\//,
    /(?:^|\/)tests?\//,
  ],

  configFilenames: new Set([
    // JS/TS package managers
    "package.json",
    "package-lock.json",
    // TypeScript / JavaScript config
    "tsconfig.json",
    "jsconfig.json",
    // Linters
    ".eslintrc",
    ".eslintrc.js",
    ".eslintrc.json",
    ".eslintrc.yml",
    "eslint.config.js",
    "eslint.config.mjs",
    "eslint.config.ts",
    // Formatters
    ".prettierrc",
    ".prettierrc.js",
    ".prettierrc.json",
    ".prettierrc.yml",
    "prettier.config.js",
    "prettier.config.mjs",
    "prettier.config.ts",
    // Editor / environment
    ".editorconfig",
    ".gitignore",
    ".gitattributes",
    ".npmrc",
    ".npmignore",
    ".nvmrc",
    ".node-version",
    ".tool-versions",
    ".env.example",
    // Transpilers
    "babel.config.js",
    "babel.config.json",
    "babel.config.mjs",
    "babel.config.cjs",
    ".babelrc",
    // Test runners
    "jest.config.js",
    "jest.config.ts",
    "jest.config.mjs",
    "vitest.config.ts",
    "vitest.config.js",
    "vitest.config.mjs",
    // Bundlers
    "webpack.config.js",
    "webpack.config.ts",
    "rollup.config.js",
    "rollup.config.mjs",
    "rollup.config.ts",
    "vite.config.ts",
    "vite.config.js",
    "vite.config.mjs",
    "esbuild.config.js",
    "esbuild.config.mjs",
    // CSS tooling
    "postcss.config.js",
    "postcss.config.mjs",
    "postcss.config.cjs",
    "tailwind.config.js",
    "tailwind.config.ts",
    "tailwind.config.mjs",
    // Frameworks
    "next.config.js",
    "next.config.mjs",
    "next.config.ts",
    "nuxt.config.ts",
    "nuxt.config.js",
    "svelte.config.js",
    "astro.config.mjs",
    "astro.config.ts",
    // Cross-language build / config files (kept for backward compatibility
    // with the universal CONFIG_FILENAMES set in inventory.ts)
    "Cargo.toml",
    "Cargo.lock",
    "go.mod",
    "go.sum",
    "pyproject.toml",
    "setup.py",
    "setup.cfg",
    "Pipfile",
    "Gemfile",
    "Gemfile.lock",
    "Rakefile",
    "composer.json",
    "composer.lock",
    "Makefile",
    "GNUmakefile",
    "CMakeLists.txt",
    "Justfile",
  ]),

  skipDirectories: TYPESCRIPT_SKIP_DIRECTORIES,

  generatedFilePatterns: TYPESCRIPT_GENERATED_FILE_PATTERNS,

  entryPointPatterns: [
    /(?:^|\/)index\.[tj]sx?$/,
    /(?:^|\/)main\.[tj]sx?$/,
    /(?:^|\/)cli\.[tj]sx?$/,
    /(?:^|\/)public\.[tj]sx?$/,
    /(?:^|\/)mod\.[tj]sx?$/,
  ],

  moduleFile: "package.json",
};

/**
 * The calls that make a JavaScript or TypeScript test spawn, bind a port, use
 * the network, sleep or read the clock. JS/TS has no pack (sourcevision parses
 * it itself), so its patterns live here, as data, and are applied through
 * `matchTestBehavior` like any pack's.
 *
 * `setTimeout` is a sleep only when awaited: `await setTimeout(n)` from
 * `timers/promises`, or a global `setTimeout` resolving an awaited
 * `new Promise(r => setTimeout(r, n))`, which the caller reports as an
 * awaited `setTimeout`. One with a literal `0` delay, or none
 * (`setTimeout(r, 0)`, `setTimeout(r)`, `timers/promises` `setTimeout(0)` and
 * `setTimeout()`), only yields to the event loop and is not a sleep; a
 * variable or computed delay is, as its value is unknown. The table cannot
 * see arguments, so the consumer applies that rule through
 * {@link typescriptTestTimingPatterns}. Fake-timer calls (`vi.useFakeTimers`)
 * are not sleeps; a file that calls one of `fakeTimerCalls` waits on, and
 * reads the time from, a fake clock. Advancing a clock
 * (`vi.advanceTimersByTime`) installs none, so it is neither. A
 * behaviour whose module a `mockCalls` call names
 * (`vi.mock("node:child_process")`) is mocked; the other ways a JS/TS test
 * replaces a behaviour are in {@link typescriptTestMockPatterns}.
 */
export const typescriptTestBehaviorPatterns: TestBehaviorPatternTable = {
  patterns: [
    ...["spawn", "exec", "execFile", "fork", "spawnSync", "execSync", "execFileSync"].map(
      (callee) => ({ kind: "spawn", module: "child_process", callee }) as const,
    ),
    { kind: "spawn", module: "execa", callee: "*" },
    ...["net", "http", "https", "http2"].map(
      (module) => ({ kind: "bind", module, callee: "createServer" }) as const,
    ),
    { kind: "bind", module: "http2", callee: "createSecureServer" },
    { kind: "bind", callee: ".listen" },
    { kind: "network", callee: "fetch" },
    ...["http", "https"].flatMap((module) =>
      ["request", "get"].map((callee) => ({ kind: "network", module, callee }) as const),
    ),
    { kind: "network", module: "net", callee: "connect" },
    { kind: "network", module: "net", callee: "createConnection" },
    // Only the exports that make a request: `new MockAgent()` and
    // `axios.isAxiosError(e)` are no network call.
    ...["request", "stream", "pipeline", "connect", "upgrade", "fetch"].map(
      (callee) => ({ kind: "network", module: "undici", callee }) as const,
    ),
    ...["default", "request", "get", "delete", "head", "options", "post", "put", "patch", "postForm", "putForm", "patchForm"].map(
      (callee) => ({ kind: "network", module: "axios", callee }) as const,
    ),
    { kind: "sleep", module: "timers/promises", callee: "setTimeout" },
    { kind: "sleep", callee: "setTimeout", awaited: true },
    { kind: "wall-clock", callee: "Date.now" },
    { kind: "wall-clock", callee: "new Date", noArguments: true },
    { kind: "wall-clock", callee: "performance.now" },
    { kind: "wall-clock", module: "perf_hooks", callee: "now" },
  ],
  mockCalls: ["vi.mock", "vi.doMock", "jest.mock", "jest.doMock"],
  fakeTimerCalls: ["vi.useFakeTimers", "jest.useFakeTimers"],
};

/**
 * How a JavaScript or TypeScript test replaces one behaviour, beyond the
 * module mocks and fake timers of {@link TestBehaviorPatternTable}. Each
 * covers only what it replaces: a global's calls, one member, or `Date`.
 *
 * @experimental Internal to sourcevision's tests map; not part of the pack
 * contract, and it may change in any release.
 */
export interface TypescriptTestMockPatterns {
  /** Calls whose first argument names a global they replace (`vi.stubGlobal("fetch", …)`). */
  readonly globalStubCalls: readonly string[];
  /** Objects through which an assignment replaces a global (`globalThis.fetch = …`). */
  readonly globalObjects: readonly string[];
  /** The option that makes a module mock call keep the real code (`vi.mock(m, { spy: true })`). */
  readonly spyOnlyMockOption: string;
  /** Calls `(target, "member")` that watch one member, calling the real one until replaced. */
  readonly spyCalls: readonly string[];
  /** Methods that give a spy a replacement, chained or called later on the variable holding it. */
  readonly spyReplacements: readonly string[];
  /** Calls that set the fake clock's time: `Date` reads are then not the wall clock. */
  readonly systemTimeCalls: readonly string[];
  /** Calls that make a fake: a receiver built from one (`{ listen: vi.fn() }`) is a mock. */
  readonly mockValueCalls: readonly string[];
  /**
   * The name (last segment, without `new`) of a call whose result is a server
   * or app, so a name-only method on it (`.listen`) really binds:
   * `createServer`, `express()`, `fastify()`, an app factory (`createApp`).
   */
  readonly serverFactory: RegExp;
  /**
   * The option of a fake-timer call that limits which timers are fake
   * (`vi.useFakeTimers({ toFake: ["Date"] })`), and the listed names that fake
   * sleeps and clock reads. With an option no field here names, or a list
   * that is not plain strings, every timer is fake.
   */
  readonly fakeTimerOptions: {
    readonly option: string;
    readonly sleep: readonly string[];
    readonly wallClock: readonly string[];
  };
  /**
   * Fake-timer options that may sit beside a plain-string `toFake` list and
   * leave it alone to decide what is faked: `now` only sets where the fake
   * clock starts (`vi.useFakeTimers({ toFake: ["Date"], now: 0 })`).
   */
  readonly fakeTimerClockStartOptions: readonly string[];
  /**
   * The `wallClock` name whose clock is `performance.now()`, and the reads
   * that clock serves (`callees` as written for a global, `module`'s `now`);
   * every other wall-clock read is a `Date` read.
   */
  readonly performanceClock: { readonly name: string; readonly callees: readonly string[]; readonly module: string };
  /** Jest's option listing timer names to leave real (`doNotFake: ["Date"]`). */
  readonly fakeTimerExcludeOption: string;
  /** Jest's option that, set `true`, installs legacy fake timers, which leave `Date` and `performance` real. */
  readonly fakeTimerLegacyOption: string;
  /**
   * Options that, set `true`, advance the fake clock with real time
   * (Vitest's `shouldAdvanceTime`, Jest's `advanceTimers`): a timer waits
   * about its real delay, so sleeps stay real while clock reads stay fake.
   */
  readonly fakeTimerAdvanceOptions: readonly string[];
  /**
   * A wrapper whose result runs a program: `promisify(exec)`. `module` and
   * `callee` name the wrapper (`promisify` from `util`), `wraps` the module
   * and functions it turns into a spawn when given (`exec`, `execFile`).
   */
  readonly promisify: {
    readonly module: string;
    readonly callee: string;
    readonly wraps: { readonly module: string; readonly callees: readonly string[] };
  };
  /** Module mock calls that are not hoisted: they replace a module only where it is loaded after them (a later dynamic `import()`; for Jest, also a later `require()`). */
  readonly deferredMockCalls: readonly string[];
  /** Calls that load a mocked module's real code inside its factory, beside the factory's own `importOriginal` parameter. */
  readonly actualImportCalls: readonly string[];
}

/** @experimental See {@link TypescriptTestMockPatterns}. */
export const typescriptTestMockPatterns: TypescriptTestMockPatterns = {
  globalStubCalls: ["vi.stubGlobal"],
  globalObjects: ["globalThis", "global", "window"],
  spyOnlyMockOption: "spy",
  spyCalls: ["vi.spyOn", "jest.spyOn"],
  spyReplacements: ["mockImplementation", "mockReturnValue", "mockResolvedValue", "mockRejectedValue"]
    .flatMap((m) => [m, `${m}Once`]),
  systemTimeCalls: ["vi.setSystemTime", "jest.setSystemTime"],
  mockValueCalls: ["vi.fn", "jest.fn", "vi.mocked", "jest.mocked"],
  serverFactory: /^(?:create(?:Secure)?Server|express|fastify|polka|Koa|Hono|Server|(?:create|make|build|start|setup)\w*(?:App|Application|Server))$/,
  fakeTimerOptions: { option: "toFake", sleep: ["setTimeout"], wallClock: ["Date", "performance"] },
  fakeTimerClockStartOptions: ["now"],
  performanceClock: { name: "performance", callees: ["performance.now"], module: "perf_hooks" },
  fakeTimerExcludeOption: "doNotFake",
  fakeTimerLegacyOption: "legacyFakeTimers",
  fakeTimerAdvanceOptions: ["shouldAdvanceTime", "advanceTimers"],
  promisify: { module: "util", callee: "promisify", wraps: { module: "child_process", callees: ["exec", "execFile"] } },
  deferredMockCalls: ["vi.doMock", "jest.doMock"],
  actualImportCalls: ["vi.importActual", "jest.requireActual"],
};

/**
 * What a JavaScript or TypeScript test's timing findings read beyond
 * {@link TestBehaviorPatternTable}: which sleeps only yield, what a test body
 * is, and which calls assert.
 *
 * @experimental Internal to sourcevision's tests map; not part of the pack
 * contract, and it may change in any release.
 */
export interface TypescriptTestTimingPatterns {
  /**
   * Sleep calls and the index of their delay argument. A literal `0` there,
   * or no argument, only yields to the event loop: not a sleep. `module` and
   * `callee` read as in a behaviour pattern; without `module`, a global.
   */
  readonly sleepDelays: ReadonlyArray<{ readonly module?: string; readonly callee: string; readonly delayArgument: number }>;
  /** Calls (and chains on them: `it.only`, `test.each(t)`) whose function argument is a test body. */
  readonly testCalls: readonly string[];
  /** Hooks: a function handed to one runs, around the tests of its suite (`beforeEach(setup)`). */
  readonly hookCalls: readonly string[];
  /** The hooks among `hookCalls` that run once before their suite's tests, ahead of every per-test hook. */
  readonly onceBeforeHookCalls: readonly string[];
  /** Calls (and chains on them) whose function argument is a suite body: a hook in it covers that suite. */
  readonly suiteCalls: readonly string[];
  /** Names whose calls, and chains on them, assert: `expect(x).toBe(1)`, `assert.equal(a, b)`. */
  readonly assertionCalls: readonly string[];
  /** Modules (without `node:`) whose imported functions assert: `strictEqual` from `node:assert`. */
  readonly assertionModules: readonly string[];
}

/** @experimental See {@link TypescriptTestTimingPatterns}. */
export const typescriptTestTimingPatterns: TypescriptTestTimingPatterns = {
  sleepDelays: [
    { module: "timers/promises", callee: "setTimeout", delayArgument: 0 },
    { callee: "setTimeout", delayArgument: 1 },
  ],
  testCalls: ["it", "test"],
  hookCalls: ["beforeEach", "afterEach", "beforeAll", "afterAll"],
  onceBeforeHookCalls: ["beforeAll"],
  suiteCalls: ["describe"],
  assertionCalls: ["expect", "assert"],
  assertionModules: ["assert", "assert/strict"],
};
