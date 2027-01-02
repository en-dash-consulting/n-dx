/**
 * Discover the commands that run or build this project.
 *
 * The dashboard offers these as buttons, so the list is also the allowlist:
 * `routes-run-commands.ts` executes an entry by its id and never takes a
 * binary from the caller. That is what keeps a control for "run the dev
 * server" from being a way to run anything at all over HTTP.
 *
 * Detection is deliberately shallow — a manifest read and a lookup of
 * well-known script names. It is a convenience that offers the obvious
 * command, not a build-system integration, and a project whose entry point
 * is not conventional simply gets no offer rather than a wrong one.
 *
 * @module web/server/run-command-detect
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A command the dashboard is willing to run, and how to spawn it. */
export interface DetectedCommand {
  /** Stable identifier; the only thing a caller may name. */
  id: string;
  /** How the command reads to a human, e.g. `pnpm run dev`. */
  label: string;
  /** Whether this serves (stays up) or builds (finishes). */
  kind: "run" | "build";
  /** Executable, spawned without a shell. */
  bin: string;
  /** Fixed arguments. Anything the user adds is appended as separate argv. */
  args: string[];
  /** Where the command was found, shown so an offer can be judged. */
  source: string;
}

/**
 * npm script names worth offering, and what each one is.
 *
 * Ordered: the first match of each kind becomes the default offer, so `dev`
 * beats `start` for a project that has both.
 */
const SCRIPT_KINDS: ReadonlyArray<readonly [string, "run" | "build"]> = [
  ["dev", "run"],
  ["start", "run"],
  ["serve", "run"],
  ["preview", "run"],
  ["build", "build"],
  ["compile", "build"],
  ["bundle", "build"],
];

/** Lockfile → package manager. First match wins. */
const LOCKFILES: ReadonlyArray<readonly [string, string]> = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lockb", "bun"],
  ["package-lock.json", "npm"],
];

/**
 * The only package managers this will ever spawn.
 *
 * `packageManager` is repo content, and a checkout is not trusted input —
 * `evaluateRepoTrust` does not even inventory `package.json`, so a field
 * naming an arbitrary executable would reach `spawn` with nothing to warn the
 * operator. An unrecognised declaration falls back to npm rather than being
 * honoured.
 */
const KNOWN_PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);

/**
 * Which package manager this project uses.
 *
 * The lockfile is the strongest signal — it is what the project actually
 * installs with. `packageManager` is consulted next, and npm is the fallback
 * because it ships with Node.
 */
export function detectPackageManager(projectDir: string): string {
  for (const [file, pm] of LOCKFILES) {
    if (existsSync(join(projectDir, file))) return pm;
  }
  const pkg = readJson(join(projectDir, "package.json"));
  const declared = typeof pkg?.packageManager === "string" ? pkg.packageManager : null;
  if (declared) {
    // Name only: the field is conventionally `name@version`.
    const name = declared.split("@")[0].trim();
    if (KNOWN_PACKAGE_MANAGERS.has(name)) return name;
  }
  return "npm";
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  } catch {
    // A manifest we cannot parse offers nothing; it is not an error worth
    // failing the whole detection for.
    return null;
  }
}

function fromPackageJson(projectDir: string): DetectedCommand[] {
  const pkg = readJson(join(projectDir, "package.json"));
  const scripts = pkg?.scripts;
  if (!scripts || typeof scripts !== "object") return [];

  const available = scripts as Record<string, unknown>;
  const pm = detectPackageManager(projectDir);
  const out: DetectedCommand[] = [];

  for (const [name, kind] of SCRIPT_KINDS) {
    if (typeof available[name] !== "string") continue;
    out.push({
      id: `${pm}:${name}`,
      label: `${pm} run ${name}`,
      kind,
      bin: pm,
      args: ["run", name],
      source: `package.json scripts.${name}`,
    });
  }
  return out;
}

/** Conventional Python entry points, in the order they are preferred. */
const PYTHON_ENTRIES: ReadonlyArray<readonly [string, ...string[]]> = [
  // Alone it only prints its help.
  ["manage.py", "runserver"],
  ["main.py"],
  ["app.py"],
  ["run.py"],
];

function fromPython(projectDir: string): DetectedCommand[] {
  const isPythonProject =
    existsSync(join(projectDir, "pyproject.toml")) ||
    existsSync(join(projectDir, "requirements.txt")) ||
    existsSync(join(projectDir, "setup.py"));
  if (!isPythonProject) return [];

  // `python3` is not on PATH on Windows, where the launcher is `python`.
  const bin = process.platform === "win32" ? "python" : "python3";

  for (const [entry, ...rest] of PYTHON_ENTRIES) {
    if (!existsSync(join(projectDir, entry))) continue;
    return [{
      id: `python:${entry}`,
      label: [bin, entry, ...rest].join(" "),
      kind: "run",
      bin,
      args: [entry, ...rest],
      source: entry,
    }];
  }
  return [];
}

function fromCargo(projectDir: string): DetectedCommand[] {
  if (!existsSync(join(projectDir, "Cargo.toml"))) return [];
  return [
    { id: "cargo:run", label: "cargo run", kind: "run", bin: "cargo", args: ["run"], source: "Cargo.toml" },
    { id: "cargo:build", label: "cargo build", kind: "build", bin: "cargo", args: ["build"], source: "Cargo.toml" },
  ];
}

function fromGo(projectDir: string): DetectedCommand[] {
  if (!existsSync(join(projectDir, "go.mod"))) return [];
  return [
    { id: "go:run", label: "go run .", kind: "run", bin: "go", args: ["run", "."], source: "go.mod" },
    { id: "go:build", label: "go build ./...", kind: "build", bin: "go", args: ["build", "./..."], source: "go.mod" },
  ];
}

/** Make targets worth offering, and what each one is. */
const MAKE_TARGETS: ReadonlyArray<readonly [string, "run" | "build"]> = [
  ["run", "run"],
  ["dev", "run"],
  ["serve", "run"],
  ["build", "build"],
];

function fromMakefile(projectDir: string): DetectedCommand[] {
  const path = join(projectDir, "Makefile");
  if (!existsSync(path)) return [];
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }

  const out: DetectedCommand[] = [];
  for (const [target, kind] of MAKE_TARGETS) {
    // A target is a line starting at column 0 with `name:` — not a variable
    // assignment and not an indented recipe line.
    const declared = new RegExp(`^${target}\\s*:(?!=)`, "m").test(text);
    if (!declared) continue;
    out.push({
      id: `make:${target}`,
      label: `make ${target}`,
      kind,
      bin: "make",
      args: [target],
      source: `Makefile ${target}:`,
    });
  }
  return out;
}

/**
 * Every run and build command detected for this project.
 *
 * Node comes first because a repo that has both a `package.json` and, say, a
 * `Makefile` is nearly always driven by the former.
 */
export function detectCommands(projectDir: string): DetectedCommand[] {
  const found = [
    ...fromPackageJson(projectDir),
    ...fromPython(projectDir),
    ...fromCargo(projectDir),
    ...fromGo(projectDir),
    ...fromMakefile(projectDir),
  ];

  // Ids are the execution key, so a duplicate would make the target ambiguous.
  const seen = new Set<string>();
  return found.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
}

// CSI covers colours and cursor moves; OSC (window titles, hyperlinks) ends
// at BEL or ST; the last branch is a two-byte escape such as a cursor save
// (ESC 7) or a reset (ESC c).
const ANSI_ESCAPE = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[0-~])/g;

/** Text without ANSI escape sequences. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE, "");
}

/**
 * Every address in a text, each with what follows it up to a space or a quote.
 * One that stands inside another (`https://example.com/?back=http://localhost:80`)
 * belongs to that one. One right after a separator is its own.
 */
const ADDRESSES = /[a-z][a-z0-9+.-]{0,30}:\/\/(?:(?![,;|)>\]][a-z][a-z0-9+.-]{0,30}:\/\/)[^\s"'`])+/gi;
const LOCAL = /^(https?):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::\]|\[::1\]):(\d{2,5})(?!\d)([/?#].*)?/i;
/** What a sentence puts after an address. */
const AFTER = [")", ">", "]", ",", ";", "."];
/** Closing bracket → the one that opens it. */
const OPENS = new Map([[")", "("], [">", "<"], ["]", "["]]);
const MAX_ADDRESS = 2_000;

/** Where an address ends, without what the sentence around it put there. A bracket the address opened itself is its own. */
function endOfAddress(text: string): number {
  const open = new Map<string, number>(), own = new Set<number>();
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i), opener = OPENS.get(char);
    if (opener === undefined) open.set(char, (open.get(char) ?? 0) + 1);
    else if (open.get(opener)) {
      open.set(opener, open.get(opener)! - 1);
      own.add(i);
    }
  }
  let end = text.length;
  while (AFTER.includes(text.charAt(end - 1)) && !own.has(end - 1)) end--;
  return end;
}

/**
 * The first localhost URL a process advertises in its output.
 *
 * Dev servers pick a port at runtime and shift it when one is busy, so the
 * port is read from what the process actually said rather than assumed.
 * A wildcard bind is reported as localhost, which is what a browser on this
 * machine can actually open. The query and the part after `#` stay: Jupyter's
 * token is in there.
 *
 * Which of several local addresses is the app's can't be told: an app that says
 * "Connecting to API http://localhost:4798" first is given that address.
 *
 * Colour codes are stripped first: Vite bolds the port
 * (`localhost:\x1b[1m5173\x1b[22m/`), which would otherwise break the match,
 * and a reset after the URL would otherwise be read as part of its path.
 */
export function findLocalUrl(output: string): string | null {
  for (const [address] of stripAnsi(output).matchAll(ADDRESSES)) {
    const local = LOCAL.exec(address.slice(0, endOfAddress(address)));
    if (!local) continue;
    const [, scheme = "", digits, rest = ""] = local, port = Number(digits);
    if (port < 1 || port > 65535) continue;
    const url = `${scheme.toLowerCase()}://localhost:${port}${rest}`;
    if (url.length <= MAX_ADDRESS) return url;
  }
  return null;
}
