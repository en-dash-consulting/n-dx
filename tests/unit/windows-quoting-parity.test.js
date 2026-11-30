/**
 * Cross-package parity guard for Windows CLI token quoting.
 *
 * `quoteWindowsToken` / `buildWindowsCliCommandLine` are intentionally
 * duplicated between two packages (the orchestration tier must not import
 * @n-dx/llm-client — spawn-only rule):
 *   - packages/llm-client/src/exec.ts   (canonical)
 *   - packages/core/win-spawn.js         (core-side twin — consumed by config.js
 *                                         and pair-programming.js)
 *
 * config.js re-exports from win-spawn.js, so testing win-spawn.js directly is
 * the primary guard; the config.js import is retained for backward compatibility.
 *
 * A divergence between the two produces different command lines for the same
 * spawn, which is exactly the class of Windows bug this hardening work fixes.
 * This test asserts both implementations emit IDENTICAL command lines for a
 * table of edge-case tokens (spaces, embedded quotes, trailing backslash,
 * cmd.exe metacharacters, empty string, %VAR%).
 *
 * BOTH twins are imported from SOURCE. Do not repoint llm-client at
 * `dist/public.js`: comparing a source-side twin against a compiled-artifact
 * twin makes an unbuilt change to exec.ts look like a divergence between the
 * two packages. That misfire has already happened once — dist still held the
 * pre-`WINDOWS_BARE_BINARY_RE` builder, so this test reported
 * `"claude" "--print" "hi"` against source's `claude "--print" "hi"` when the
 * two implementations were in fact identical and only the build was stale.
 * Integration tests that spawn real CLIs have good reason to run against
 * compiled output; a pure-function parity guard does not.
 *
 * ## Why the twin still exists — decision, not oversight (task f3f909c2)
 *
 * Extracting these functions into a tiny foundation-tier package that both sides
 * import was evaluated and REJECTED. The evidence:
 *
 * - CHURN IS NEARLY ZERO AND CO-CHANGE IS PERFECT. win-spawn.js has been touched
 *   3 times in its life, and all 3 commits also touched exec.ts. The "update the
 *   twin" discipline has held 3/3.
 * - THERE IS NO DRIFT TODAY. A structural diff of the two implementations shows
 *   identical logic; only three explanatory comments differ.
 * - THE COST IS PERMANENT AND DISPROPORTIONATE. ~60 lines of pure string logic
 *   would buy a 7th published package (version bumps, changesets, build and
 *   exports wiring) plus an allowlist hole in the spawn-only rule. That rule's
 *   value comes from being near-absolute; one documented exception is a precedent
 *   the next contributor will cite for something less pure.
 * - A SECOND TWIN PAIR NOW EXISTS. treeKillCommand / treeKillSpawnOptions are
 *   duplicated between llm-client's process-tree.ts and core's child-lifecycle.js,
 *   guarded by tests/unit/tree-kill-parity.test.js. Extracting only the quoting
 *   pair leaves two inconsistent patterns; extracting both grows the new package
 *   from "quoting" into "Windows process primitives". Keeping twins keeps ONE
 *   documented pattern, used twice.
 *
 * WHAT WOULD JUSTIFY REVISITING: the churn assumption breaking — a change to
 * either copy that is NOT mirrored in the same commit, or a third twin pair
 * appearing. At that point the discipline is no longer carrying the weight and a
 * shared module earns its cost.
 *
 * Because the twin is staying, this guard is deliberately stronger than a sampled
 * table: see the exhaustive enumeration below.
 */
import { describe, it, expect } from "vitest";
import {
  buildWindowsCliCommandLine as buildLlm,
  assertNoWindowsEnvExpansion as assertLlm,
} from "../../packages/llm-client/src/exec.ts";
import {
  disableCwdCommandSearch as disableLlm,
  isBareCommandName as bareLlm,
  noCwdSearchEnv as noCwdLlm,
  pathOnlyEnv as pathOnlyLlm,
  resolveCommandOnPath as resolveLlm,
} from "../../packages/llm-client/src/command-path.ts";
import {
  buildWindowsCliCommandLine as buildWinSpawn,
  assertNoWindowsEnvExpansion as assertWinSpawn,
  disableCwdCommandSearch as disableWinSpawn,
  isBareCommandName as bareWinSpawn,
  noCwdSearchEnv as noCwdWinSpawn,
  pathOnlyEnv as pathOnlyWinSpawn,
  resolveCommandOnPath as resolveWinSpawn,
} from "../../packages/core/win-spawn.js";
import { buildWindowsCliCommandLine as buildConfig } from "../../packages/core/config.js";

/** Edge-case tokens exercised through both builders as args. */
const EDGE_TOKENS = [
  "claude", // plain
  "--print", // flag
  "hello world", // spaces
  'has"quote', // embedded quote
  'say "hello"', // spaces + embedded quotes
  "C:\\tools\\claude.cmd", // path, no space
  "C:\\Program Files\\claude\\claude.cmd", // spaced path
  "C:\\Users\\Tom&Jerry\\out.txt", // cmd.exe metacharacter (&)
  "a|b>c<d^e(f)g!h", // metacharacter soup
  "", // empty positional arg
  "C:\\dir with space\\", // trailing backslash before closing quote
  'a\\"b', // backslash run before embedded quote
  "%USERPROFILE%\\out", // %VAR% (expansion survives quoting — documented limitation)
];

describe("Windows quoting parity: exec.ts twin === win-spawn.js twin", () => {
  it("produces identical command lines for the edge-case token table", () => {
    const binary = "C:\\Program Files\\claude\\claude.cmd";
    for (const token of EDGE_TOKENS) {
      const args = ["--flag", token, "tail"];
      expect(buildWinSpawn(binary, args)).toBe(buildLlm(binary, args));
    }
  });

  it("produces identical command lines when the binary itself is an edge case", () => {
    for (const binary of EDGE_TOKENS) {
      const args = ["--print", "hi"];
      expect(buildWinSpawn(binary, args)).toBe(buildLlm(binary, args));
    }
  });
});

/**
 * The quoting algorithm's state machine only distinguishes three input classes:
 * a backslash, a double quote, and "anything else". Enumerating every string up
 * to length 5 over one representative of each — plus a space, since it is what
 * makes quoting observable — is therefore exhaustive for the logic rather than a
 * sample of it: 1365 tokens covering every reachable run-length and adjacency.
 *
 * This is what makes keeping the twin defensible. A curated table can miss the
 * one adjacency a future edit gets wrong; this cannot.
 */
function enumerateTokens(alphabet, maxLength) {
  const tokens = [""];
  let frontier = [""];
  for (let length = 1; length <= maxLength; length++) {
    const next = [];
    for (const prefix of frontier) {
      for (const ch of alphabet) next.push(prefix + ch);
    }
    tokens.push(...next);
    frontier = next;
  }
  return tokens;
}

describe("Windows quoting parity: exhaustive over the algorithm's input classes", () => {
  const ALPHABET = ["\\", '"', " ", "a"];
  const TOKENS = enumerateTokens(ALPHABET, 5);

  it("enumerates every token up to length 5 (sanity check on the generator)", () => {
    // 1 + 4 + 16 + 64 + 256 + 1024. A silently-empty generator would make the
    // assertions below pass while testing nothing.
    expect(TOKENS).toHaveLength(1365);
    expect(new Set(TOKENS).size).toBe(TOKENS.length);
  });

  it("both twins agree on every enumerated token as an argument", () => {
    const binary = "claude";
    const divergent = TOKENS.filter(
      (token) => buildWinSpawn(binary, [token]) !== buildLlm(binary, [token]),
    );
    expect(divergent).toEqual([]);
  });

  it("both twins agree on every enumerated token as the binary", () => {
    const divergent = TOKENS.filter(
      (token) => buildWinSpawn(token, ["--print"]) !== buildLlm(token, ["--print"]),
    );
    expect(divergent).toEqual([]);
  });
});

describe("config.js re-exports win-spawn.js (backward compat)", () => {
  it("config.js and win-spawn.js emit identical command lines", () => {
    const binary = "C:\\Program Files\\claude\\claude.cmd";
    for (const token of EDGE_TOKENS) {
      const args = ["--flag", token, "tail"];
      expect(buildConfig(binary, args)).toBe(buildWinSpawn(binary, args));
    }
  });
});

/**
 * The `%VAR%` refusal is part of the twin too, and the half that was unpinned
 * when #790 added it. A guard that one copy tightens and the other does not is
 * a spawn that one package refuses and the other runs. Each token is tried
 * against an environment that defines OS and nothing else; the twins must agree
 * on whether to refuse and on the message.
 */
describe("Windows guard parity: exec.ts twin === win-spawn.js twin", () => {
  const ENV = { OS: "Windows_NT", Path: "C:\\Windows" };
  const GUARD_TOKENS = [
    ...EDGE_TOKENS,
    "model%INJECT%",
    "x%OS%y",
    "x%os%y",
    "x%OS:~0,3%y",
    'x%OS:W=" & whoami & echo %y',
    "x%Path%y",
    "m%CMDCMDLINE:~-1%",
    "x%CD%y",
    "%RANDOM%",
    "%ERRORLEVEL%",
    "%=C:%",
    "%=ExitCode%",
    "m%__APPDIR__%",
    "m%__CD__:~-1%",
    "a\necho SECOND",
    "a\r\necho SECOND",
    "C:\\Users\\100%cool\\claude.cmd",
    "50%undefined_var%x",
    "%undefined_var:~1%",
    "%%",
    "%",
    "%:~1%",
  ];

  function outcome(assertFn, token) {
    try {
      assertFn(["claude", token], ENV);
      return "spawns";
    } catch (err) {
      return `refuses: ${err.message}`;
    }
  }

  it("agrees on every guard token", () => {
    const divergent = GUARD_TOKENS.filter((token) => outcome(assertWinSpawn, token) !== outcome(assertLlm, token));
    expect(divergent).toEqual([]);
  });

  it("refuses the tokens the proof of concept used", () => {
    for (const token of ["m%CMDCMDLINE:~-1%", "x%OS:~0,3%y", "m%__APPDIR__%", "a\necho SECOND"]) {
      expect(outcome(assertLlm, token), token).toMatch(/^refuses/);
    }
  });
});

/**
 * The PATH-only lookup is part of the twin too: core's `ndx pair` reviewer and
 * `claude` checks spawn through win-spawn.js, everything else through
 * llm-client. A lookup one copy confines to PATH and the other lets reach the
 * project is a binary the checkout chose, running in one package only. The
 * file system is stubbed (`_isExecutable`), so every case runs on any host.
 */
describe("PATH-only lookup parity: command-path.ts twin === win-spawn.js twin", () => {
  const FILES = new Set(
    [
      "C:\\proj\\claude.exe",
      "C:\\proj\\node_modules\\.bin\\rex.cmd",
      "D:\\tools\\claude.cmd",
      "D:\\tools\\pnpm.CMD",
      "D:\\tools\\git.exe",
      "E:\\other\\claude.exe",
      "/proj/claude",
      "/usr/bin/claude",
    ].map((f) => f.toLowerCase()),
  );
  const isExecutable = (p) => FILES.has(p.toLowerCase());
  const WIN_PATHS = [
    ["C:\\proj", "C:\\proj\\node_modules\\.bin", ".", "D:\\tools", "E:\\other"].join(";"),
    ['"D:\\tools"', "E:\\other"].join(";"),
    ["C:\\PROJ", "rel"].join(";"),
    "",
  ];
  const NAMES = ["claude", "pnpm", "git", "rex", "rex.cmd", "claude.exe", "./claude", "C:\\tools\\claude.exe", "/usr/bin/claude", ""];
  const EXTENSIONS = [undefined, [".com", ".exe"]];

  it("resolves every name to the same path on Windows", () => {
    for (const PATH of WIN_PATHS) {
      for (const name of NAMES) {
        for (const extensions of EXTENSIONS) {
          const options = { projectDir: "C:\\proj", env: { Path: PATH }, extensions, _platform: "win32", _isExecutable: isExecutable };
          expect(resolveWinSpawn(name, options), `${name} on ${PATH}`).toBe(resolveLlm(name, options));
        }
      }
    }
  });

  it("resolves every name to the same path on POSIX", () => {
    for (const PATH of ["/proj:/usr/bin", "/usr/bin", ".:/proj"]) {
      for (const name of ["claude", "./claude"]) {
        const options = { projectDir: "/proj", env: { PATH }, _platform: "linux", _isExecutable: isExecutable };
        expect(resolveWinSpawn(name, options), `${name} on ${PATH}`).toBe(resolveLlm(name, options));
      }
    }
  });

  it("builds the same child environments", () => {
    for (const PATH of WIN_PATHS) {
      const env = { Path: PATH, KEEP: "1", nodefaultcurrentdirectoryinexepath: "0" };
      const options = { projectDir: "C:\\proj", _platform: "win32" };
      expect(pathOnlyWinSpawn(env, options)).toEqual(pathOnlyLlm(env, options));
      expect(noCwdWinSpawn(env)).toEqual(noCwdLlm(env));
    }
  });

  it("agrees on which names are bare", () => {
    for (const name of NAMES) expect(bareWinSpawn(name), name).toBe(bareLlm(name));
  });

  it("turns the process-wide switch on the same way", () => {
    for (const platform of ["win32", "linux"]) {
      for (const start of [{}, { nodefaultcurrentdirectoryinexepath: "0" }, { NoDefaultCurrentDirectoryInExePath: "1" }]) {
        const a = { ...start };
        const b = { ...start };
        disableWinSpawn(a, platform);
        disableLlm(b, platform);
        expect(a).toEqual(b);
      }
    }
  });
});
