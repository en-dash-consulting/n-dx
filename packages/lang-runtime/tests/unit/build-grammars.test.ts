/** The grammar build script's options: where grammars land and which are built. */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GRAMMARS,
  TOOLCHAIN_PLATFORM,
  TREE_SITTER_CLI,
  WASM_TOOLCHAIN,
  fetchVerified,
  grammarBuildSteps,
  grammarSourceDir,
  grammarWasmPath,
  isMainModule,
  parseBuildArgs,
  toolchainEnv,
} from "../../scripts/build-grammars.mjs";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/build-grammars.mjs", import.meta.url));

describe("build-grammars WASM toolchain", () => {
  it("maps every platform the CLI is pinned for, and no other", () => {
    expect(Object.keys(TOOLCHAIN_PLATFORM).sort()).toEqual(Object.keys(TREE_SITTER_CLI.sha256).sort());
  });

  it("pins wasi-sdk and binaryen for every platform that builds WASM, and only those", () => {
    const platforms = Object.values(TOOLCHAIN_PLATFORM).filter((p) => p !== null).sort();
    expect(platforms).toEqual(["arm64-linux", "arm64-macos", "arm64-windows", "x86_64-linux", "x86_64-macos", "x86_64-windows"]);
    for (const toolchain of Object.values(WASM_TOOLCHAIN)) {
      expect(Object.keys(toolchain.sha256).sort()).toEqual(platforms);
      for (const pin of Object.values(toolchain.sha256)) expect(pin).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("fetches the archives the CLI would fetch", () => {
    const wasi = WASM_TOOLCHAIN["wasi-sdk"];
    const binaryen = WASM_TOOLCHAIN.binaryen;
    expect(wasi.url(wasi.version, "arm64-linux")).toBe(
      "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-34/wasi-sdk-34.0-arm64-linux.tar.gz",
    );
    expect(binaryen.url(binaryen.version, "arm64-linux")).toBe(
      "https://github.com/WebAssembly/binaryen/releases/download/version_132/binaryen-version_132-aarch64-linux.tar.gz",
    );
    expect(binaryen.url(binaryen.version, "x86_64-macos")).toMatch(/binaryen-version_132-x86_64-macos\.tar\.gz$/);
  });

  it("hands both toolchains to the CLI by env, so it downloads neither", () => {
    const env = toolchainEnv({ "wasi-sdk": "/cache/wasi", binaryen: "/cache/binaryen" }, { PATH: "/bin" });
    expect(env).toEqual({ PATH: "/bin", TREE_SITTER_WASI_SDK_PATH: "/cache/wasi", TREE_SITTER_BINARYEN_PATH: "/cache/binaryen" });
    expect(() => toolchainEnv({ "wasi-sdk": "/cache/wasi" }, {})).toThrow(/binaryen.*TREE_SITTER_BINARYEN_PATH/);
  });
});

describe("build-grammars main-module guard", () => {
  it("is true for the script's own path and false for another", () => {
    const url = pathToFileURL(realpathSync(SCRIPT)).href;
    expect(isMainModule(SCRIPT, url)).toBe(true);
    expect(isMainModule(join(dirname(SCRIPT), "update-pack-goldens.mjs"), url)).toBe(false);
    expect(isMainModule(undefined, url)).toBe(false);
  });

  it("runs main through a symlinked path", () => {
    const dir = mkdtempSync(join(tmpdir(), "build-grammars-"));
    try {
      const link = join(dir, "scripts");
      symlinkSync(dirname(SCRIPT), link, "junction");
      const linked = join(link, "build-grammars.mjs");
      expect(isMainModule(linked, pathToFileURL(realpathSync(SCRIPT)).href)).toBe(true);
      // Without --out, main fails before any download: proof it ran.
      const run = spawnSync(process.execPath, [linked], { encoding: "utf8" });
      expect(run.status).toBe(1);
      expect(run.stderr).toMatch(/--out <dir> is required/);
    } finally {
      removeTempDirSync(dir);
    }
  });
});

describe("build-grammars grammar subdirectory", () => {
  const source = resolve("build/src/tree-sitter-php-0.25.1");

  it("builds at the archive root when the grammar names no subdir", () => {
    expect(grammarSourceDir(source, GRAMMARS["tree-sitter-python"])).toBe(source);
  });

  it("builds tree-sitter-php from its php/ grammar (PHP mixed with HTML), not php_only/", () => {
    expect(GRAMMARS["tree-sitter-php"].subdir).toBe("php");
    expect(grammarSourceDir(source, GRAMMARS["tree-sitter-php"])).toBe(join(source, "php"));
  });

  it("refuses a subdir that leaves the archive", () => {
    expect(() => grammarSourceDir(source, { subdir: "../elsewhere" })).toThrow(/not inside its archive/);
    expect(() => grammarSourceDir(source, { subdir: "." })).toThrow(/not inside its archive/);
    expect(() => grammarSourceDir(source, { subdir: resolve("/abs") })).toThrow(/not inside its archive/);
  });

  it("names only relative subdirs inside the archive in GRAMMARS", () => {
    for (const [name, grammar] of Object.entries(GRAMMARS)) {
      expect(() => grammarSourceDir(source, grammar), name).not.toThrow();
    }
  });

  describe("build steps over an extracted archive", () => {
    let archive = "";
    beforeEach(() => {
      archive = mkdtempSync(join(tmpdir(), "build-grammars-src-"));
    });
    afterEach(() => removeTempDirSync(archive));

    const write = (rel: string): void => {
      mkdirSync(dirname(join(archive, rel)), { recursive: true });
      writeFileSync(join(archive, rel), "");
    };

    it("checks for parser.c and builds in the subdir, not at the archive root", () => {
      write("php/src/parser.c");
      write("php_only/src/parser.c");
      const dir = join(archive, "php");
      expect(grammarBuildSteps(archive, { subdir: "php" }, "/out/tree-sitter-php.wasm")).toEqual([
        { args: ["build", "--wasm", "--output", "/out/tree-sitter-php.wasm", dir], cwd: dir },
      ]);
    });

    it("generates in the subdir when its parser.c is missing, even with one at the root", () => {
      write("src/parser.c");
      write("php/grammar.js");
      const dir = join(archive, "php");
      expect(grammarBuildSteps(archive, { subdir: "php" }, "/out/x.wasm")).toEqual([
        { args: ["generate"], cwd: dir },
        { args: ["build", "--wasm", "--output", "/out/x.wasm", dir], cwd: dir },
      ]);
    });

    it("builds at the root without a subdir", () => {
      write("src/parser.c");
      expect(grammarBuildSteps(archive, {}, "/out/x.wasm")).toEqual([
        { args: ["build", "--wasm", "--output", "/out/x.wasm", archive], cwd: archive },
      ]);
    });
  });
});

describe("build-grammars downloads", () => {
  const SOURCE = "https://example.test/grammar.tar.gz";
  const BODY = "grammar bytes";
  const PIN = createHash("sha256").update(BODY).digest("hex");

  let cacheDir = "";
  let delays: number[] = [];
  let log: string[] = [];
  beforeEach(() => {
    cacheDir = mkdtempSync(join(tmpdir(), "build-grammars-cache-"));
    delays = [];
    log = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => void log.push(line));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    removeTempDirSync(cacheDir);
  });

  type Attempt = () => Response | Promise<Response>;
  const ok: Attempt = () => new Response(BODY);
  const status = (code: number, statusText = ""): Attempt => () => new Response("refused", { status: code, statusText });
  const rejects = (cause?: unknown): Attempt => () =>
    Promise.reject(new TypeError("fetch failed", cause === undefined ? undefined : { cause }));
  const brokenBody: Attempt = () =>
    new Response(
      new ReadableStream({
        start: (controller) => controller.error(new TypeError("terminated", { cause: new Error("other side closed") })),
      }),
    );
  const withCode = (message: string, code: string): Error => Object.assign(new Error(message), { code });

  /** Download through a fake fetch that plays `attempts` in order, then repeats the last. */
  function download(...attempts: Attempt[]) {
    let made = 0;
    const fetch = vi.fn(async () => attempts[Math.min(made++, attempts.length - 1)]());
    const wait = async (ms: number): Promise<void> => void delays.push(ms);
    const result: Promise<Buffer> = fetchVerified(SOURCE, PIN, "grammar.tar.gz", cacheDir, { fetch, wait });
    return { fetch, result };
  }

  const failure = (result: Promise<unknown>): Promise<Error> =>
    result.then(
      () => expect.fail("the download succeeded"),
      (error: Error) => error,
    );

  it.each<[string, Attempt]>([
    ["a rejected fetch", rejects(withCode("read ECONNRESET", "ECONNRESET"))],
    ["a failed body read", brokenBody],
    ["HTTP 408", status(408)],
    ["HTTP 429", status(429)],
    ["HTTP 500", status(500)],
    ["HTTP 503", status(503)],
    ["HTTP 599", status(599)],
  ])("retries after %s, then caches the verified bytes", async (_name, firstAttempt) => {
    const { fetch, result } = download(firstAttempt, ok);
    expect((await result).toString()).toBe(BODY);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(delays).toEqual([2000]);
    expect(readdirSync(cacheDir)).toEqual(["grammar.tar.gz"]);
    expect(readFileSync(join(cacheDir, "grammar.tar.gz"), "utf8")).toBe(BODY);
  });

  it("says why and how long it waits before each retry", async () => {
    await download(status(503, "Service Unavailable"), brokenBody, ok).result;
    expect(log).toEqual([
      `GET ${SOURCE} failed: 503 Service Unavailable; retrying in 2s`,
      `GET ${SOURCE} failed: other side closed; retrying in 4s`,
    ]);
  });

  it("releases the body of a retried response, ignoring a failure to", async () => {
    const cancel = vi.fn(() => Promise.reject(new Error("cannot cancel")));
    await download(() => new Response(new ReadableStream({ cancel }), { status: 503 }), ok).result;
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Attempt, string]>([
    [
      "a cause code its message omits",
      rejects(withCode("Connect Timeout Error", "UND_ERR_CONNECT_TIMEOUT")),
      "UND_ERR_CONNECT_TIMEOUT: Connect Timeout Error",
    ],
    ["a cause code its message repeats", rejects(withCode("read ECONNRESET", "ECONNRESET")), "read ECONNRESET"],
    [
      "each address of an AggregateError with an empty message",
      rejects(
        Object.assign(
          new AggregateError([
            withCode("connect ECONNREFUSED 192.0.2.1:443", "ECONNREFUSED"),
            withCode("connect ENETUNREACH 2001:db8::1:443", "ENETUNREACH"),
          ]),
          { code: "ECONNREFUSED" },
        ),
      ),
      "connect ECONNREFUSED 192.0.2.1:443; connect ENETUNREACH 2001:db8::1:443",
    ],
    ["an error with no cause", rejects(), "fetch failed"],
    ["an HTTP status", status(502, "Bad Gateway"), "502 Bad Gateway"],
  ])("gives up after 4 attempts, naming %s", async (_name, attempt, cause) => {
    const { fetch, result } = download(attempt);
    const error = await failure(result);
    expect(error.message).toBe(`GET ${SOURCE} failed after 4 attempts: ${cause}`);
    expect(error.cause).toBeInstanceOf(Error);
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(delays).toEqual([2000, 4000, 8000]);
    expect(readdirSync(cacheDir)).toEqual([]);
  });

  it("reports the last failure when the attempts fail in different ways", async () => {
    const last = new TypeError("fetch failed", { cause: withCode("read ECONNRESET", "ECONNRESET") });
    const { result } = download(status(503), status(429), status(502), () => Promise.reject(last));
    const error = await failure(result);
    expect(error.message).toBe(`GET ${SOURCE} failed after 4 attempts: read ECONNRESET`);
    expect(error.cause).toBe(last);
  });

  it("fails a 404 after one attempt", async () => {
    const { fetch, result } = download(status(404, "Not Found"), ok);
    expect((await failure(result)).message).toBe(`GET ${SOURCE} failed: 404 Not Found`);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(delays).toEqual([]);
  });

  it("fails a nonstandard 600 after one attempt", async () => {
    // Node's fetch passes such a status through, but `new Response()` rejects it.
    const nonstandard = { ok: false, status: 600, statusText: "", body: null } as Response;
    const { fetch, result } = download(() => nonstandard, ok);
    expect((await failure(result)).message).toBe(`GET ${SOURCE} failed: 600`);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(delays).toEqual([]);
  });

  it("fails a checksum mismatch after one attempt and caches nothing", async () => {
    const { fetch, result } = download(() => new Response("tampered"), ok);
    expect((await failure(result)).message).toContain(`Checksum mismatch for ${SOURCE}`);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(delays).toEqual([]);
    expect(readdirSync(cacheDir)).toEqual([]);
  });
});

describe("build-grammars options", () => {
  it("builds into --out, resolved against the working directory", () => {
    expect(parseBuildArgs(["--out", "some/dir"]).outDir).toBe(resolve("some/dir"));
    expect(grammarWasmPath("tree-sitter-go", "/packs/go/build/grammars")).toBe(join("/packs/go/build/grammars", "tree-sitter-go.wasm"));
  });

  it("builds every grammar into --out when none is named", () => {
    expect(parseBuildArgs(["--out", "out"]).names).toEqual(Object.keys(GRAMMARS));
  });

  it("builds nothing without --out: each grammar belongs to one pack", () => {
    expect(() => parseBuildArgs([])).toThrow(/--out <dir> is required/);
    expect(() => parseBuildArgs(["tree-sitter-go"])).toThrow(/--out <dir> is required/);
  });

  it("builds only the grammars named", () => {
    expect(parseBuildArgs(["--out", "out", "tree-sitter-go", "tree-sitter-sql"]).names).toEqual(["tree-sitter-go", "tree-sitter-sql"]);
  });

  it("refuses an unknown grammar, naming the known ones", () => {
    expect(() => parseBuildArgs(["--out", "out", "tree-sitter-cobol"])).toThrow(/Unknown grammar tree-sitter-cobol; known: tree-sitter-java/);
  });
});
