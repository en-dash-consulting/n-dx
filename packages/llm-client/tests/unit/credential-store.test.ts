/**
 * The per-user credential store: lookup order, format, permissions, lock.
 *
 * Every test uses its own temp ndx home and placeholder values; none reads the
 * developer's real store. The cross-process two-writer test spawns the built
 * library and lives in tests/e2e/credential-store-writers.test.ts.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { platform, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  EMPTY_LOCK_STALE_MS,
  createFilled,
  credentialStatus,
  credentialStorePath,
  credentialStoreStatKey,
  inspectLock,
  parseIcaclsOutput,
  takeOverStaleLock,
  takeoverGuardPath,
  resolveCredential,
  restrictToOwnerWindows,
  setCredential,
  setHelperCredential,
  storedCredentialNames,
  unsetCredential,
  type CredentialWriteOptions,
  type LockFs,
} from "../../src/credential-store.js";

/** Pass-through fs spies: which paths were opened, and what each link carried. */
const fsCalls = vi.hoisted(() => ({
  opened: [] as string[],
  linked: [] as { src: string; dst: string; contentAtLink: string }[],
  /** When set, linkSync fails with this code, as on a volume without hard links. */
  linkError: undefined as string | undefined,
}));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    openSync: (path: string, ...rest: unknown[]) => {
      fsCalls.opened.push(String(path));
      return (fs.openSync as (...a: unknown[]) => number)(path, ...rest);
    },
    linkSync: (src: string, dst: string) => {
      fsCalls.linked.push({ src: String(src), dst: String(dst), contentAtLink: fs.readFileSync(src, "utf-8") });
      if (fsCalls.linkError !== undefined) {
        throw Object.assign(new Error(`${fsCalls.linkError}: link '${src}' -> '${dst}'`), { code: fsCalls.linkError });
      }
      return fs.linkSync(src, dst);
    },
  };
});

const isWindows = platform() === "win32";
const PLACEHOLDER = "placeholder-file-key";
/**
 * A dead lock holder's PID that no process holds: above Linux's pid_max
 * ceiling, macOS's 99999 and any PID Windows hands out. A just-exited child's
 * PID is not dead for long on Windows, which recycles it within milliseconds.
 */
const DEAD_PID = 2 ** 30;

/**
 * icacls stand-in for every write: on win32 the store restricts its file with
 * icacls, and this file starts no process on any system.
 */
const ownerOnlyIcacls = ((_binary: string, args: string[]) => (args.length === 1 ? `${args[0]} alice:(F)` : "")) as unknown as
  CredentialWriteOptions["execFileSyncImpl"];

let home: string;
let warnings: string[];
let options: CredentialWriteOptions;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "ndx-cred-store-"));
  warnings = [];
  options = { ndxHome: home, env: {}, warn: (m) => warnings.push(m), execFileSyncImpl: ownerOnlyIcacls, username: "alice" };
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

const storePath = (): string => join(home, "credentials.json");
const readStoreJson = (): any => JSON.parse(readFileSync(storePath(), "utf-8"));

describe("credentialStorePath", () => {
  it("is credentials.json in the ndx home", () => {
    expect(credentialStorePath({ ndxHome: home })).toBe(storePath());
  });

  it("follows NDX_HOME when no ndx home is given", () => {
    expect(credentialStorePath({ env: { NDX_HOME: home } })).toBe(storePath());
  });
});

describe("resolveCredential", () => {
  it("is undefined when neither the environment nor the store holds one", () => {
    expect(resolveCredential("typesafe", options)).toBeUndefined();
  });

  it("reads the store when the environment variable is unset", () => {
    setCredential("typesafe", PLACEHOLDER, options);
    expect(resolveCredential("typesafe", options)).toEqual({ value: PLACEHOLDER, source: "file" });
  });

  it("prefers a non-blank TYPESAFE_API_KEY over a different stored value", () => {
    setCredential("typesafe", PLACEHOLDER, options);
    const env = { TYPESAFE_API_KEY: "placeholder-env-key" };
    expect(resolveCredential("typesafe", { ...options, env })).toEqual({ value: "placeholder-env-key", source: "env" });
  });

  it("ignores a blank TYPESAFE_API_KEY", () => {
    setCredential("typesafe", PLACEHOLDER, options);
    expect(resolveCredential("typesafe", { ...options, env: { TYPESAFE_API_KEY: "  " } })?.source).toBe("file");
  });

  it("reads a name with no environment variable from the store alone", () => {
    setCredential("connection:jira-1", "placeholder-token", options);
    expect(resolveCredential("connection:jira-1", options)).toEqual({ value: "placeholder-token", source: "file" });
  });

  it("does not return an entry whose backend it does not know", () => {
    writeFileSync(storePath(), JSON.stringify({ version: 1, entries: { typesafe: { backend: "helper", command: "pass x" } } }), { mode: 0o600 });
    expect(resolveCredential("typesafe", options)).toBeUndefined();
  });
});

describe("entry names", () => {
  it.each(["typesafe", "connection:abc-1", "a.b_c", "0x"])("accepts %s", (name) => {
    expect(() => setCredential(name, PLACEHOLDER, options)).not.toThrow();
  });

  it.each(["", "Typesafe", "-x", ":x", "a b", "a/b"])("refuses %j", (name) => {
    expect(() => setCredential(name, PLACEHOLDER, options)).toThrow(/Invalid credential name/);
    expect(() => resolveCredential(name, options)).toThrow(/Invalid credential name/);
  });
});

describe("file format", () => {
  it("writes {version: 1, entries: {<name>: {backend: file, value, updatedAt}}}", () => {
    setCredential("typesafe", `  ${PLACEHOLDER}\n`, options);
    const store = readStoreJson();
    expect(store).toEqual({
      version: 1,
      entries: { typesafe: { backend: "file", value: PLACEHOLDER, updatedAt: expect.any(String) } },
    });
    expect(Number.isNaN(Date.parse(store.entries.typesafe.updatedAt))).toBe(false);
  });

  it("refuses an empty or multi-line value", () => {
    expect(() => setCredential("typesafe", "   ", options)).toThrow(/empty/);
    expect(() => setCredential("typesafe", "a\nb", options)).toThrow(/multi-line/);
    expect(existsSync(storePath())).toBe(false);
  });

  it("keeps unknown top-level and entry fields, and other entries, across a write", () => {
    writeFileSync(storePath(), JSON.stringify({
      version: 1,
      future: { kept: true },
      entries: {
        typesafe: { backend: "file", value: "old-placeholder", updatedAt: "2026-01-01T00:00:00.000Z", note: "kept" },
        "connection:x": { backend: "file", value: "other-placeholder", updatedAt: "2026-01-01T00:00:00.000Z" },
      },
    }), { mode: 0o600 });

    setCredential("typesafe", PLACEHOLDER, options);

    const store = readStoreJson();
    expect(store.future).toEqual({ kept: true });
    expect(store.entries.typesafe).toMatchObject({ backend: "file", value: PLACEHOLDER, note: "kept" });
    expect(store.entries["connection:x"].value).toBe("other-placeholder");
  });

  it("never overwrites a store of an unknown version, and reads it as empty with one warning", () => {
    const original = JSON.stringify({ version: 2, entries: { typesafe: { backend: "file", value: PLACEHOLDER } } });
    writeFileSync(storePath(), original, { mode: 0o600 });

    expect(resolveCredential("typesafe", options)).toBeUndefined();
    expect(resolveCredential("typesafe", options)).toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/version 2/);

    expect(() => setCredential("typesafe", "new-placeholder", options)).toThrow(/Refusing to overwrite/);
    expect(() => unsetCredential("typesafe", options)).toThrow(/Refusing to overwrite/);
    expect(readFileSync(storePath(), "utf-8")).toBe(original);
  });

  it("does not quote an unparseable store in its warning", () => {
    writeFileSync(storePath(), `{"version": 1, "entries": {"typesafe": {"value": "${PLACEHOLDER}"`, { mode: 0o600 });
    expect(resolveCredential("typesafe", options)).toBeUndefined();
    expect(warnings.join("\n")).not.toContain(PLACEHOLDER);
    expect(() => setCredential("typesafe", "x", options)).toThrow(/not valid JSON/);
  });
});

describe("unsetCredential", () => {
  it("removes the entry, keeps the others, and reports whether anything was removed", () => {
    setCredential("typesafe", PLACEHOLDER, options);
    setCredential("connection:x", "other-placeholder", options);
    expect(unsetCredential("typesafe", options)).toBe(true);
    expect(unsetCredential("typesafe", options)).toBe(false);
    expect(resolveCredential("typesafe", options)).toBeUndefined();
    expect(Object.keys(readStoreJson().entries)).toEqual(["connection:x"]);
  });

  it("does not create a store when there is nothing to remove", () => {
    expect(unsetCredential("typesafe", options)).toBe(false);
    expect(existsSync(storePath())).toBe(false);
  });
});

describe("storedCredentialNames", () => {
  it("lists every entry's name, sorted, whatever its backend, and only those with a prefix when given one", () => {
    const run = vi.fn(() => "never-run");
    setCredential("typesafe", PLACEHOLDER, options);
    setCredential("connection:b:https:b.example:443", "b-placeholder", options);
    setHelperCredential("connection:a", ["op", "read", "op://vault/a"], options);
    setCredential("connection-origin:a", "https://a.example", options);
    expect(storedCredentialNames({ ...options, helperExec: run })).toEqual([
      "connection-origin:a", "connection:a", "connection:b:https:b.example:443", "typesafe",
    ]);
    expect(storedCredentialNames({ ...options, prefix: "connection:", helperExec: run })).toEqual(["connection:a", "connection:b:https:b.example:443"]);
    expect(run).not.toHaveBeenCalled();
  });

  it("is empty when there is no store", () => {
    expect(storedCredentialNames(options)).toEqual([]);
  });
});

describe("atomic write", () => {
  it("leaves no temp or lock file behind", () => {
    setCredential("typesafe", PLACEHOLDER, options);
    setCredential("typesafe", "second-placeholder", options);
    expect(readdirSync(home)).toEqual(["credentials.json"]);
  });
});

describe.skipIf(isWindows)("POSIX permissions", () => {
  it("ends with the file 0600 and its directory 0700", () => {
    const dir = join(home, "nested-home");
    chmodSync(home, 0o755);
    setCredential("typesafe", PLACEHOLDER, { ...options, ndxHome: dir });
    expect(statSync(join(dir, "credentials.json")).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);

    chmodSync(dir, 0o755);
    setCredential("typesafe", PLACEHOLDER, { ...options, ndxHome: dir });
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });

  it("refuses a group- or world-readable store with a warning naming the fix, once", () => {
    setCredential("typesafe", PLACEHOLDER, options);
    chmodSync(storePath(), 0o644);

    expect(resolveCredential("typesafe", options)).toBeUndefined();
    expect(resolveCredential("typesafe", options)).toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`chmod 600 ${storePath()}`);
    expect(warnings[0]).not.toContain(PLACEHOLDER);

    chmodSync(storePath(), 0o640);
    expect(resolveCredential("typesafe", options)).toBeUndefined();

    // The fix is seen without a restart.
    chmodSync(storePath(), 0o600);
    expect(resolveCredential("typesafe", options)?.value).toBe(PLACEHOLDER);
  });

  // Root ignores directory permissions, so the EACCES this needs never happens.
  it.skipIf(process.getuid?.() === 0)("reads an ndx home it cannot search as empty, warning once, never throwing", () => {
    const dir = join(home, "locked-home");
    setCredential("typesafe", PLACEHOLDER, { ...options, ndxHome: dir });
    chmodSync(dir, 0o000);
    try {
      expect(resolveCredential("typesafe", { ...options, ndxHome: dir })).toBeUndefined();
      expect(resolveCredential("typesafe", { ...options, ndxHome: dir })).toBeUndefined();
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("EACCES");
    } finally {
      chmodSync(dir, 0o700);
    }
    // Once readable again, the key is found without a restart.
    expect(resolveCredential("typesafe", { ...options, ndxHome: dir })?.value).toBe(PLACEHOLDER);
  });

  it("a write replaces a too-open store with an owner-only one", () => {
    setCredential("typesafe", PLACEHOLDER, options);
    chmodSync(storePath(), 0o644);
    setCredential("typesafe", PLACEHOLDER, options);
    expect(statSync(storePath()).mode & 0o777).toBe(0o600);
  });
});

describe("read cache", () => {
  it("sees a rewrite by another writer without a restart", () => {
    setCredential("typesafe", PLACEHOLDER, options);
    expect(resolveCredential("typesafe", options)?.value).toBe(PLACEHOLDER);

    // Another process's write: new content, a later mtime.
    writeFileSync(storePath(), JSON.stringify({
      version: 1,
      entries: { typesafe: { backend: "file", value: "rewritten-placeholder", updatedAt: "2026-01-01T00:00:00.000Z" } },
    }), { mode: 0o600 });
    expect(resolveCredential("typesafe", options)?.value).toBe("rewritten-placeholder");
  });

  it("sees a removed store", () => {
    setCredential("typesafe", PLACEHOLDER, options);
    expect(resolveCredential("typesafe", options)).toBeDefined();
    rmSync(storePath());
    expect(resolveCredential("typesafe", options)).toBeUndefined();
  });

  // On Linux two chmods close together often leave the change time unmoved,
  // so the mode itself must be part of the key.
  it("keys a permission change apart even when no timestamp moved", () => {
    setCredential("typesafe", PLACEHOLDER, options);
    const stats = statSync(storePath());
    // Explicit modes: on Windows a file's mode is 0o100666, so OR-ing bits in changes nothing.
    const closed = { ...stats, mode: 0o100600 } as typeof stats;
    const opened = { ...stats, mode: 0o100644 } as typeof stats;
    expect(credentialStoreStatKey(opened)).not.toBe(credentialStoreStatKey(closed));
    expect(credentialStoreStatKey({ ...closed } as typeof stats)).toBe(credentialStoreStatKey(closed));
  });
});

describe("credentialStatus", () => {
  const fingerprint = (v: string): string => createHash("sha256").update(v).digest("hex").slice(0, 8);

  it("reports source, backend and an 8-character fingerprint, never the value", () => {
    setCredential("typesafe", PLACEHOLDER, options);
    const status = credentialStatus("typesafe", options);
    expect(status).toEqual({
      name: "typesafe",
      source: "file",
      backend: "file",
      fingerprint: fingerprint(PLACEHOLDER),
      helperCommand: null,
      helperResult: null,
      envVar: "TYPESAFE_API_KEY",
      storePath: storePath(),
      storeProblem: null,
    });
    expect(JSON.stringify(status)).not.toContain(PLACEHOLDER);
  });

  it("fingerprints the environment's value when it wins, and still names the stored backend", () => {
    setCredential("typesafe", PLACEHOLDER, options);
    const status = credentialStatus("typesafe", { ...options, env: { TYPESAFE_API_KEY: "placeholder-env-key" } });
    expect(status).toMatchObject({ source: "env", backend: "file", fingerprint: fingerprint("placeholder-env-key") });
  });

  it("is all null when nothing is set", () => {
    expect(credentialStatus("typesafe", options)).toMatchObject({ source: null, backend: null, fingerprint: null });
  });
});

describe("cross-process lock", () => {
  const lockPath = (): string => `${storePath()}.lock`;

  it("waits for a live holder and fails naming it", () => {
    writeFileSync(lockPath(), JSON.stringify({ pid: process.pid, token: "other", since: "2026-01-01T00:00:00.000Z" }));
    expect(() => setCredential("typesafe", PLACEHOLDER, { ...options, lockTimeoutMs: 100 }))
      .toThrow(new RegExp(`held by PID ${process.pid}`));
    // The other holder's lock is left alone.
    expect(existsSync(lockPath())).toBe(true);
    expect(existsSync(storePath())).toBe(false);
  });

  it("takes over a lock whose holder is dead", () => {
    writeFileSync(lockPath(), JSON.stringify({ pid: DEAD_PID, token: "dead", since: "2026-01-01T00:00:00.000Z" }));
    setCredential("typesafe", PLACEHOLDER, { ...options, lockTimeoutMs: 1_000 });
    expect(resolveCredential("typesafe", options)?.value).toBe(PLACEHOLDER);
    expect(existsSync(lockPath())).toBe(false);
  });

  it("takes over an empty lock older than the threshold", () => {
    writeFileSync(lockPath(), "");
    const old = (Date.now() - EMPTY_LOCK_STALE_MS - 1_000) / 1_000;
    utimesSync(lockPath(), old, old);
    setCredential("typesafe", PLACEHOLDER, { ...options, lockTimeoutMs: 1_000 });
    expect(resolveCredential("typesafe", options)?.value).toBe(PLACEHOLDER);
    expect(existsSync(lockPath())).toBe(false);
  });

  it("waits for a fresh empty lock: its writer is still writing it", () => {
    writeFileSync(lockPath(), "");
    expect(() => setCredential("typesafe", PLACEHOLDER, { ...options, lockTimeoutMs: 100 })).toThrow(/Timed out/);
    expect(existsSync(lockPath())).toBe(true);
  });

  it("never removes a live lock that replaced the one judged stale", () => {
    writeFileSync(lockPath(), JSON.stringify({ pid: DEAD_PID, token: "dead", since: "2026-01-01T00:00:00.000Z" }));
    const judged = inspectLock(lockPath());
    expect(judged).toBeDefined();
    // Another writer takes the dead lock over and creates its own live lock.
    expect(takeOverStaleLock(lockPath(), judged!)).toBe(true);
    const live = JSON.stringify({ pid: process.pid, token: "live", since: "2026-01-01T00:00:00.000Z" });
    writeFileSync(lockPath(), live, { flag: "wx" });
    // A second writer acting on its earlier judgement leaves the live lock in place.
    expect(takeOverStaleLock(lockPath(), judged!)).toBe(false);
    expect(readFileSync(lockPath(), "utf-8")).toBe(live);
    expect(readdirSync(dirname(lockPath())).filter((f) => f.endsWith(".takeover"))).toEqual([]);
  });

  it("waits while a live writer holds the takeover guard however old, and reclaims a dead holder's", () => {
    const LIVE = 1001;
    const DEAD = 1002;
    const seams = { now: () => Date.now() + 365 * 24 * 3_600_000, pidAlive: (pid: number) => pid === LIVE };
    writeFileSync(lockPath(), holder(DEAD));
    const judged = inspectLock(lockPath())!;
    const guard = takeoverGuardPath(lockPath(), judged);
    writeFileSync(guard, holder(LIVE));
    expect(takeOverStaleLock(lockPath(), judged, seams)).toBe(false);
    expect(existsSync(guard)).toBe(true);
    expect(existsSync(lockPath())).toBe(true);

    writeFileSync(guard, holder(DEAD));
    setCredential("typesafe", PLACEHOLDER, { ...options, lockTimeoutMs: 1_000, clock: seams.now, pidAlive: seams.pidAlive });
    expect(resolveCredential("typesafe", options)?.value).toBe(PLACEHOLDER);
    expect(existsSync(lockPath())).toBe(false);
    expect(existsSync(guard)).toBe(false);
  });

  it("never removes a filled lock with a live PID, however old the clock says it is", () => {
    const LIVE = 1001;
    writeFileSync(lockPath(), holder(LIVE));
    const farFuture = () => Date.now() + 365 * 24 * 3_600_000;
    expect(() => setCredential("typesafe", PLACEHOLDER, {
      ...options, lockTimeoutMs: 100, clock: farFuture, pidAlive: (pid) => pid === LIVE,
    })).toThrow(new RegExp(`held by PID ${LIVE}`));
    expect(readFileSync(lockPath(), "utf-8")).toBe(holder(LIVE));
  });

  it("reclaims an older version's empty lock only once the injected clock passes the threshold", () => {
    writeFileSync(lockPath(), "");
    const created = statSync(lockPath()).mtimeMs;
    expect(() => setCredential("typesafe", PLACEHOLDER, {
      ...options, lockTimeoutMs: 100, clock: () => created + EMPTY_LOCK_STALE_MS - 1,
    })).toThrow(/Timed out/);
    setCredential("typesafe", PLACEHOLDER, { ...options, lockTimeoutMs: 1_000, clock: () => created + EMPTY_LOCK_STALE_MS });
    expect(resolveCredential("typesafe", options)?.value).toBe(PLACEHOLDER);
    expect(existsSync(lockPath())).toBe(false);
  });
});

describe("createFilled", () => {
  const target = (): string => join(home, "x.lock");

  it("links the file into place already filled and leaves no temp file", () => {
    const content = holder(process.pid);
    expect(createFilled(target(), content)).toBe(true);
    expect(readFileSync(target(), "utf-8")).toBe(content);
    expect(readdirSync(home)).toEqual(["x.lock"]);
  });

  it("counts a link that hits EEXIST as held, leaving the existing file untouched", () => {
    writeFileSync(target(), "theirs");
    expect(createFilled(target(), holder(process.pid))).toBe(false);
    expect(readFileSync(target(), "utf-8")).toBe("theirs");
    expect(readdirSync(home)).toEqual(["x.lock"]);
  });

  it("never opens the real path: it appears by linking a temp file already filled", () => {
    fsCalls.opened.length = 0;
    fsCalls.linked.length = 0;
    const content = holder(process.pid);
    createFilled(target(), content);
    expect(fsCalls.opened).not.toContain(target());
    expect(fsCalls.linked).toHaveLength(1);
    expect(fsCalls.linked[0].dst).toBe(target());
    expect(fsCalls.linked[0].src).toMatch(/^.+\/x\.lock\.[0-9a-f-]{36}\.tmp$|^.+\\x\.lock\.[0-9a-f-]{36}\.tmp$/);
    expect(fsCalls.linked[0].contentAtLink).toBe(content);
  });

  it("takes the store lock and the takeover guard through a filled link", () => {
    const DEAD = 1002;
    writeFileSync(join(home, "credentials.json.lock"), holder(DEAD));
    fsCalls.linked.length = 0;
    setCredential("typesafe", PLACEHOLDER, { ...options, lockTimeoutMs: 1_000, pidAlive: () => false });
    const linked = fsCalls.linked.map((l) => ({ dst: l.dst.slice(home.length + 1), pid: JSON.parse(l.contentAtLink).pid }));
    // Lock (EEXIST: the dead holder's), guard, then lock again; every link filled.
    expect(linked.map((l) => l.pid)).toEqual([process.pid, process.pid, process.pid]);
    expect(linked[0].dst).toBe("credentials.json.lock");
    expect(linked[1].dst).toMatch(/^credentials\.json\.lock\.[0-9a-f]{16}\.takeover$/);
    expect(linked[2].dst).toBe("credentials.json.lock");
  });
});

describe("an ndx home without hard links", () => {
  const lockPath = (): string => `${storePath()}.lock`;
  const ownerPath = (): string => join(lockPath(), "owner.json");
  const farFuture = () => Date.now() + 365 * 24 * 3_600_000;

  afterEach(() => {
    fsCalls.linkError = undefined;
  });

  for (const code of ["ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EPERM", "EXDEV"]) {
    it(`writes and removes credentials when link fails with ${code}`, () => {
      fsCalls.linkError = code;
      setCredential("typesafe", PLACEHOLDER, options);
      expect(resolveCredential("typesafe", options)?.value).toBe(PLACEHOLDER);
      expect(unsetCredential("typesafe", options)).toBe(true);
      expect(readdirSync(home).filter((f) => f !== "credentials.json")).toEqual([]);
    });
  }

  it("publishes a directory lock whose owner file is complete when it appears", () => {
    fsCalls.linkError = "ENOTSUP";
    const content = holder(process.pid);
    expect(createFilled(lockPath(), content)).toBe(true);
    expect(statSync(lockPath()).isDirectory()).toBe(true);
    expect(readFileSync(ownerPath(), "utf-8")).toBe(content);
    expect(readdirSync(lockPath())).toEqual(["owner.json"]);
    expect(inspectLock(lockPath())?.pid).toBe(process.pid);
    // A second writer finds it held.
    expect(createFilled(lockPath(), holder(1001))).toBe(false);
    expect(readFileSync(ownerPath(), "utf-8")).toBe(content);
    expect(readdirSync(home)).toEqual(["credentials.json.lock"]);
  });

  it("never judges an owner-less lock directory stale: its writer is about to rename the owner in", () => {
    fsCalls.linkError = "ENOTSUP";
    mkdirSync(lockPath());
    expect(() => setCredential("typesafe", PLACEHOLDER, {
      ...options, lockTimeoutMs: 100, clock: farFuture, pidAlive: () => false,
    })).toThrow(/Timed out/);
    expect(existsSync(lockPath())).toBe(true);
    expect(existsSync(storePath())).toBe(false);
  });

  it("waits for a live holder's directory lock however old", () => {
    fsCalls.linkError = "ENOTSUP";
    mkdirSync(lockPath());
    writeFileSync(ownerPath(), holder(1001));
    expect(() => setCredential("typesafe", PLACEHOLDER, {
      ...options, lockTimeoutMs: 100, clock: farFuture, pidAlive: (pid) => pid === 1001,
    })).toThrow(/held by PID 1001/);
    expect(readFileSync(ownerPath(), "utf-8")).toBe(holder(1001));
  });

  it("takes over a dead holder's directory lock, through a directory guard", () => {
    fsCalls.linkError = "ENOTSUP";
    mkdirSync(lockPath());
    writeFileSync(ownerPath(), holder(1002));
    setCredential("typesafe", PLACEHOLDER, { ...options, lockTimeoutMs: 1_000, pidAlive: () => false });
    expect(resolveCredential("typesafe", options)?.value).toBe(PLACEHOLDER);
    expect(readdirSync(home)).toEqual(["credentials.json"]);
  });

  it("reclaims a dead holder's directory guard and waits on a live one's", () => {
    fsCalls.linkError = "ENOTSUP";
    const LIVE = 1001;
    const DEAD = 1002;
    const seams = { now: farFuture, pidAlive: (pid: number) => pid === LIVE };
    mkdirSync(lockPath());
    writeFileSync(ownerPath(), holder(DEAD));
    const judged = inspectLock(lockPath())!;
    const guard = takeoverGuardPath(lockPath(), judged);
    mkdirSync(guard);
    writeFileSync(join(guard, "owner.json"), holder(LIVE));
    expect(takeOverStaleLock(lockPath(), judged, seams)).toBe(false);
    expect(existsSync(guard)).toBe(true);
    expect(existsSync(ownerPath())).toBe(true);

    writeFileSync(join(guard, "owner.json"), holder(DEAD));
    setCredential("typesafe", PLACEHOLDER, { ...options, lockTimeoutMs: 1_000, clock: seams.now, pidAlive: seams.pidAlive });
    expect(resolveCredential("typesafe", options)?.value).toBe(PLACEHOLDER);
    expect(readdirSync(home)).toEqual(["credentials.json"]);
  });

  it("still fails on a link error that is not a missing capability", () => {
    fsCalls.linkError = "EIO";
    expect(() => setCredential("typesafe", PLACEHOLDER, options)).toThrow(/EIO/);
    expect(readdirSync(home)).toEqual([]);
  });
});

function holder(pid: number): string {
  return JSON.stringify({ pid, token: `t${pid}`, since: "2026-01-01T00:00:00.000Z" });
}

describe("Windows delete-pending lock files", () => {
  const lockPath = (): string => `${storePath()}.lock`;
  /**
   * Real fs whose `op` on `target` throws `code` the first `times` calls, as
   * Windows does for a file another process is deleting.
   */
  function flakyLockFs(op: keyof LockFs, code: string, target: string | ((path: string) => boolean), times = 1) {
    const state = { thrown: 0 };
    const matches = typeof target === "string" ? (path: string) => path === target : target;
    const fail = (which: keyof LockFs, path: string): void => {
      if (which !== op || !matches(path) || state.thrown >= times) return;
      state.thrown++;
      throw Object.assign(new Error(`${code}: operation not permitted, ${op} '${path}'`), { code });
    };
    const fs: LockFs = {
      stat: (p) => { fail("stat", p); return statSync(p); },
      readFile: (p) => { fail("readFile", p); return readFileSync(p, "utf-8"); },
      link: (a, b) => { fail("link", b); linkSync(a, b); },
      rm: (p) => { fail("rm", p); rmSync(p, { force: true }); },
    };
    return { fs, state };
  }

  /** The lock's own temp files, not the store writer's. */
  const lockTemp = (path: string): boolean => path.startsWith(`${lockPath()}.`) && path.endsWith(".tmp");
  const lockTempsIn = (): string[] => readdirSync(home).filter((name) => lockTemp(join(home, name)));

  const win32 = (lockFs: LockFs, extra: Partial<CredentialWriteOptions> = {}): CredentialWriteOptions => ({
    ...options, platform: "win32", lockFs, lockTimeoutMs: 2_000, ...extra,
  });

  for (const [op, code] of [["stat", "EPERM"], ["stat", "EBUSY"], ["readFile", "EPERM"], ["readFile", "EACCES"]] as const) {
    it(`retries when inspecting a dead holder's lock fails with ${code} on ${op}, and the update lands`, () => {
      writeFileSync(lockPath(), holder(1002));
      const { fs, state } = flakyLockFs(op, code, lockPath());
      setCredential("typesafe", PLACEHOLDER, win32(fs, { pidAlive: () => false }));
      expect(state.thrown).toBe(1);
      expect(resolveCredential("typesafe", { ...options, platform: "win32" })?.value).toBe(PLACEHOLDER);
      expect(readdirSync(home)).toEqual(["credentials.json"]);
    });
  }

  it("retries a link onto a delete-pending lock without taking the no-hard-links path", () => {
    const { fs, state } = flakyLockFs("link", "EPERM", lockPath());
    setCredential("typesafe", PLACEHOLDER, win32(fs));
    expect(state.thrown).toBe(1);
    // The probe linked, so the retry linked the lock rather than making a directory.
    expect(fsCalls.linked.filter((l) => l.dst.startsWith(`${lockPath()}.`) && l.dst.endsWith(".tmp.probe"))).toHaveLength(1);
    expect(fsCalls.linked.filter((l) => l.dst === lockPath())).toHaveLength(1);
    expect(resolveCredential("typesafe", { ...options, platform: "win32" })?.value).toBe(PLACEHOLDER);
    expect(readdirSync(home)).toEqual(["credentials.json"]);
  });

  it("createFilled counts a delete-pending link target as held and leaves nothing behind", () => {
    const { fs } = flakyLockFs("link", "EPERM", lockPath());
    expect(createFilled(lockPath(), holder(process.pid), { now: Date.now, pidAlive: () => true, platform: "win32", fs })).toBe(false);
    expect(readdirSync(home)).toEqual([]);
  });

  it("still takes the directory path on Windows when the volume has no hard links", () => {
    fsCalls.linkError = "EPERM";
    try {
      const lockFs: LockFs = {
        stat: (p) => statSync(p), readFile: (p) => readFileSync(p, "utf-8"), link: (a, b) => linkSync(a, b), rm: (p) => rmSync(p, { force: true }),
      };
      expect(createFilled(lockPath(), holder(process.pid), { now: Date.now, pidAlive: () => true, platform: "win32", fs: lockFs })).toBe(true);
      expect(statSync(lockPath()).isDirectory()).toBe(true);
      rmSync(lockPath(), { recursive: true });
      setCredential("typesafe", PLACEHOLDER, win32(lockFs));
      expect(resolveCredential("typesafe", { ...options, platform: "win32" })?.value).toBe(PLACEHOLDER);
      expect(readdirSync(home)).toEqual(["credentials.json"]);
    } finally {
      fsCalls.linkError = undefined;
    }
  });

  it("retries the release when reading its own lock fails, so a landed write never throws", () => {
    // With no earlier lock, the first read of the lock file is the release's.
    const { fs, state } = flakyLockFs("readFile", "EPERM", lockPath());
    setCredential("typesafe", PLACEHOLDER, win32(fs));
    expect(state.thrown).toBe(1);
    expect(readdirSync(home)).toEqual(["credentials.json"]);
  });

  it("when a writer's release fails and its lock outlives it, the other writers take it over within their budget", () => {
    // The first writer's write lands, then every read of its own lock fails as
    // a delete-pending file does: the release gives up and the lock stays.
    const failing = flakyLockFs("readFile", "EPERM", lockPath(), Infinity);
    expect(() => setCredential("connection:w0", PLACEHOLDER, win32(failing.fs, { lockTimeoutMs: 100 }))).toThrow(/^EPERM/);
    expect(JSON.parse(readFileSync(lockPath(), "utf-8")).pid).toBe(process.pid);

    // That writer has exited: its PID is dead to every writer after it.
    const others = ["connection:w1", "connection:w2", "connection:w3"];
    const exited = (pid: number): boolean => pid !== process.pid;
    // Each would throw "Timed out waiting for the credential store lock" if it
    // waited out its budget instead of taking the lock over.
    for (const name of others) {
      setCredential(name, PLACEHOLDER, win32(flakyLockFs("readFile", "EPERM", () => false).fs, { lockTimeoutMs: 2_000, pidAlive: exited }));
    }
    for (const name of ["connection:w0", ...others]) {
      expect(resolveCredential(name, { ...options, platform: "win32" })?.value).toBe(PLACEHOLDER);
    }
    expect(readdirSync(home)).toEqual(["credentials.json"]);
  });

  it("a persistent EPERM still ends in the lock timeout, carrying the error", () => {
    writeFileSync(lockPath(), holder(1002));
    const { fs } = flakyLockFs("stat", "EPERM", lockPath(), Infinity);
    expect(() => setCredential("typesafe", PLACEHOLDER, win32(fs, { lockTimeoutMs: 100, pidAlive: () => false })))
      .toThrow(/^Timed out waiting for the credential store lock .+ If no n-dx process is running, delete .+ Last error: EPERM/);
    expect(readFileSync(lockPath(), "utf-8")).toBe(holder(1002));
    expect(existsSync(storePath())).toBe(false);
  });

  it("off Windows the same EPERM is not contention: it throws at once", () => {
    writeFileSync(lockPath(), holder(1002));
    const { fs, state } = flakyLockFs("stat", "EPERM", lockPath());
    expect(() => setCredential("typesafe", PLACEHOLDER, { ...options, platform: "linux", lockFs: fs, pidAlive: () => false }))
      .toThrow(/^EPERM/);
    expect(state.thrown).toBe(1);
    expect(existsSync(storePath())).toBe(false);
  });

  for (const host of ["win32", "linux"] as const) {
    // A real Windows file reports mode 0o666, which the linux read refuses.
    it.skipIf(host === "linux" && isWindows)(`on ${host}, a temp file that will not go after the link still lets the writer hold, write and release the lock`, () => {
      const { fs, state } = flakyLockFs("rm", "EPERM", lockTemp, Infinity);
      setCredential("typesafe", PLACEHOLDER, win32(fs, { platform: host }));
      expect(state.thrown).toBeGreaterThan(0);
      expect(resolveCredential("typesafe", { ...options, platform: host })?.value).toBe(PLACEHOLDER);
      expect(existsSync(lockPath())).toBe(false);
      expect(lockTempsIn()).toHaveLength(1);

      // The stranded temp file goes with the next lock call that can remove it.
      unsetCredential("typesafe", win32(flakyLockFs("rm", "EPERM", () => false).fs, { platform: host }));
      expect(readdirSync(home)).toEqual(["credentials.json"]);
    });
  }

  it("a temp file that resists removal once is gone after the release", () => {
    const { fs, state } = flakyLockFs("rm", "EBUSY", lockTemp);
    setCredential("typesafe", PLACEHOLDER, win32(fs));
    expect(state.thrown).toBe(1);
    expect(readdirSync(home)).toEqual(["credentials.json"]);
  });

  it("createFilled returns the published lock when its temp file cannot be removed", () => {
    const { fs } = flakyLockFs("rm", "EPERM", lockTemp, Infinity);
    const content = holder(process.pid);
    expect(createFilled(lockPath(), content, { now: Date.now, pidAlive: () => true, platform: "win32", fs })).toBe(true);
    expect(readFileSync(lockPath(), "utf-8")).toBe(content);
  });

  it("a createFilled that throws leaves no lock behind", () => {
    const { fs } = flakyLockFs("link", "EIO", lockPath());
    expect(() => createFilled(lockPath(), holder(process.pid), { now: Date.now, pidAlive: () => true, platform: "win32", fs }))
      .toThrow(/^EIO/);
    expect(readdirSync(home)).toEqual([]);
  });
});

describe("Windows owner-only ACL", () => {
  type Call = { binary: string; args: string[] };

  /** An icacls stand-in: records calls and answers reads with `aclAfter`. */
  function fakeIcacls(aclAfter: (path: string) => string[]) {
    const calls: Call[] = [];
    const impl = ((binary: string, args: string[]) => {
      calls.push({ binary, args });
      return args.length === 1 ? `${args[0]} ${aclAfter(args[0]).join("\n    ")}\n\nSuccessfully processed 1 files` : "";
    }) as unknown as CredentialWriteOptions["execFileSyncImpl"];
    return { calls, impl };
  }

  it("the writer restricts the temp file to the owner with icacls before the rename", () => {
    const { calls, impl } = fakeIcacls(() => ["DOMAIN\\alice:(F)"]);
    setCredential("typesafe", PLACEHOLDER, {
      ...options, platform: "win32", execFileSyncImpl: impl, username: "alice", env: { USERDOMAIN: "DOMAIN" },
    });

    expect(calls[0].binary).toBe("icacls");
    const [target, ...rest] = calls[0].args;
    expect(rest).toEqual(["/inheritance:r", "/grant:r", "DOMAIN\\alice:F"]);
    expect(target.startsWith(`${storePath()}.`)).toBe(true);
    expect(target.endsWith(".tmp")).toBe(true);
    expect(calls[1]).toEqual({ binary: "icacls", args: [target] });
    expect(warnings).toEqual([]);
    expect(resolveCredential("typesafe", { ...options, platform: "win32" })?.value).toBe(PLACEHOLDER);
    // No credential value ever reaches icacls.
    expect(JSON.stringify(calls)).not.toContain(PLACEHOLDER);
  });

  it("removes leftover explicit ACEs held by other principals", () => {
    let removed = false;
    const calls: Call[] = [];
    const impl = ((binary: string, args: string[]) => {
      calls.push({ binary, args });
      if (args.includes("/remove")) removed = true;
      if (args.length !== 1) return "";
      return removed ? `${args[0]} alice:(F)` : `${args[0]} NT AUTHORITY\\SYSTEM:(F)\n    alice:(F)`;
    }) as unknown as typeof import("../../src/exec.js").execFileSyncCli;

    const result = restrictToOwnerWindows("C:\\x\\credentials.json", { execFileSyncImpl: impl, username: "alice", env: {} });
    expect(result.restricted).toBe(true);
    expect(calls[2].args).toEqual(["C:\\x\\credentials.json", "/remove", "NT AUTHORITY\\SYSTEM"]);
  });

  it("warns when inheritance is still in effect after icacls", () => {
    const { impl } = fakeIcacls(() => ["BUILTIN\\Users:(I)(RX)", "alice:(F)"]);
    setCredential("typesafe", PLACEHOLDER, { ...options, platform: "win32", execFileSyncImpl: impl, username: "alice" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/inheritance is still in effect/);
  });

  it("never throws when icacls fails", () => {
    const impl = (() => { throw new Error("icacls missing"); }) as unknown as CredentialWriteOptions["execFileSyncImpl"];
    expect(restrictToOwnerWindows("C:\\x", { execFileSyncImpl: impl, username: "alice", env: {} }))
      .toEqual({ restricted: false, detail: "icacls failed: icacls missing" });
  });

  it("parses icacls output with the path on the first line", () => {
    const path = "C:\\Users\\a b\\credentials.json";
    expect(parseIcaclsOutput(`${path} NT AUTHORITY\\SYSTEM:(I)(F)\r\n    a b:(F)\r\n\r\nSuccessfully processed 1 files`, path))
      .toEqual([{ identity: "NT AUTHORITY\\SYSTEM", flags: ["I", "F"] }, { identity: "a b", flags: ["F"] }]);
  });
});
