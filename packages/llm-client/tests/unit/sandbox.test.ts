import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  buildBwrapArgs,
  buildSeatbeltProfile,
  darwinUserSecurityCacheDir,
  detectSandboxBackend,
  gitControlPathsFor,
  maskedProjectPathsFor,
  nodeOnPath,
  nodeToolchainRoots,
  OUTER_PID_NAMESPACES_ENV,
  outerPidNamespacesForChild,
  readableProjectPathsFor,
  readOnlyProjectPathsFor,
  removeSandboxPlaceholders,
  resolveSandboxSetting,
  validationSlotDirFor,
  VALIDATION_SLOT_DIRNAME,
  wrapInSandbox,
  wrapShellInSandbox,
  type SandboxPolicy,
} from "../../src/sandbox.js";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

const policy: SandboxPolicy = {
  kind: "tool",
  projectDir: "/private/tmp/proj",
  tmpDir: "/private/tmp/scratch",
  network: "none",
  homeDir: "/Users/op",
  readOnlyRoots: ["/Users/op/.nvm/versions/node/v22"],
};

/**
 * The backends exist only on macOS and Linux, and these cases compare POSIX
 * paths the builders join with the host separator; on Windows they would
 * assert path spelling, not policy.
 */
const posixOnly = describe.skipIf(process.platform === "win32");

describe("detectSandboxBackend", () => {
  it("picks Seatbelt on macOS when sandbox-exec exists", () => {
    expect(detectSandboxBackend("darwin", { exists: (p) => p === "/usr/bin/sandbox-exec", usable: () => true })).toEqual({ name: "seatbelt", available: true });
  });
  it("reports a sandbox-exec that cannot apply a profile (nested sandbox)", () => {
    const b = detectSandboxBackend("darwin", { exists: () => true, usable: () => false });
    expect(b).toMatchObject({ name: "seatbelt", available: false });
    expect(b.reason).toMatch(/cannot apply/);
  });
  it("reports a missing sandbox-exec", () => {
    const b = detectSandboxBackend("darwin", { exists: () => false });
    expect(b.available).toBe(false);
    expect(b.reason).toMatch(/sandbox-exec/);
  });
  it("picks bubblewrap on Linux when bwrap is on PATH", () => {
    expect(detectSandboxBackend("linux", { onPath: (n) => n === "bwrap", usable: () => true })).toEqual({ name: "bwrap", available: true });
    expect(detectSandboxBackend("linux", { onPath: () => true, usable: () => false }).reason).toMatch(/namespaces/);
    expect(detectSandboxBackend("linux", { onPath: () => false }).reason).toMatch(/bwrap/);
  });
  it("has no backend on Windows", () => {
    const b = detectSandboxBackend("win32", {});
    expect(b).toMatchObject({ name: "none", available: false });
  });
});

posixOnly("buildSeatbeltProfile", () => {
  const profile = buildSeatbeltProfile(policy);

  it("denies by default and grants the project and scratch read-write", () => {
    expect(profile.startsWith("(version 1)\n(deny default)\n")).toBe(true);
    expect(profile).toContain('(allow file-read* file-write* (subpath "/private/tmp/proj") (subpath "/private/tmp/scratch"))');
  });
  it("grants the toolchain read-only", () => {
    expect(profile).toMatch(/\(allow file-read\* .*\(subpath "\/usr"\).*\(subpath "\/Users\/op\/\.nvm\/versions\/node\/v22"\)\)/);
  });
  it("denies all network for tool children", () => {
    expect(profile).toContain("(deny network*)");
    expect(profile).not.toContain("remote tcp");
  });
  it("masks project state and credential directories after the grants", () => {
    const deny = profile.lastIndexOf("(deny file-read* file-write*");
    const grant = profile.indexOf("(allow file-read* file-write*");
    expect(deny).toBeGreaterThan(grant);
    const denyLine = profile.slice(deny);
    for (const p of ["/private/tmp/proj/.hench", "/private/tmp/proj/.ndx", "/private/tmp/proj/.n-dx.local.json", "/Users/op/.ssh", "/Users/op/.aws", "/Users/op/.config/gh", "/Users/op/Library/Keychains"]) {
      expect(denyLine).toContain(`(subpath "${p}")`);
    }
  });
  it("keeps .rex readable for the vendor CLI but masks the hench config", () => {
    const vendor = buildSeatbeltProfile({ ...policy, kind: "vendor-cli", network: "vendor", readWriteRoots: ["/Users/op/.claude"] });
    const denyLine = vendor.slice(vendor.lastIndexOf("(deny file-read* file-write*"));
    expect(denyLine).not.toContain('"/private/tmp/proj/.rex"');
    expect(denyLine).toContain('"/private/tmp/proj/.hench/config.json"');
    expect(vendor).toContain('(subpath "/Users/op/.claude")');
    expect(vendor).toContain('(allow network-outbound (remote tcp "*:443"))');
    expect(vendor).toContain('(allow network-bind network-inbound (local ip "localhost:*"))');
    expect(vendor).not.toContain("(deny network*)");
  });
  it("opens the network only when asked", () => {
    expect(buildSeatbeltProfile({ ...policy, network: "allow" })).toContain("(allow network*)");
  });
  it("escapes quotes in paths", () => {
    const p = buildSeatbeltProfile({ ...policy, projectDir: '/private/tmp/we"ird' });
    expect(p).toContain('(subpath "/private/tmp/we\\"ird")');
  });
});

posixOnly("buildBwrapArgs", () => {
  const exists = (p: string) => ["/usr", "/bin", "/lib", "/etc", "/private/tmp/proj/.hench", "/Users/op/.ssh"].includes(p);
  const args = buildBwrapArgs(policy, exists);

  it("binds only existing system roots read-only and the project read-write", () => {
    expect(args).toEqual(expect.arrayContaining(["--ro-bind", "/usr", "/usr", "--bind", "/private/tmp/proj", "/private/tmp/proj"]));
    expect(args).not.toContain("/lib64");
    expect(args.join(" ")).not.toContain("--ro-bind / /");
  });
  it("masks existing project state and credential dirs with an empty tmpfs", () => {
    const joined = args.join(" ");
    expect(joined).toContain("--tmpfs /private/tmp/proj/.hench");
    expect(joined).not.toContain("--tmpfs /private/tmp/proj/.rex");
    expect(joined).toContain("--tmpfs /Users/op/.ssh");
  });
  it("unshares the network for tool children only", () => {
    expect(args).toContain("--unshare-net");
    expect(buildBwrapArgs({ ...policy, network: "vendor" }, exists)).not.toContain("--unshare-net");
  });
  it("sets TMPDIR and the working directory", () => {
    expect(args.join(" ")).toContain("--setenv TMPDIR /private/tmp/scratch");
    expect(args.join(" ")).toContain("--chdir /private/tmp/proj");
  });
});

describe("wrapInSandbox", () => {
  it("prefixes sandbox-exec with the inline profile and passes argv verbatim", () => {
    const inv = wrapInSandbox("sh", ["-c", "echo $(id); rm -rf x"], policy, { name: "seatbelt", available: true });
    expect(inv.file).toBe("/usr/bin/sandbox-exec");
    expect(inv.args[0]).toBe("-p");
    expect(inv.args[1]).toContain("(deny default)");
    expect(inv.args.slice(2)).toEqual(["sh", "-c", "echo $(id); rm -rf x"]);
    expect(inv.env).toEqual({ TMPDIR: "/private/tmp/scratch" });
  });
  it("prefixes bwrap with its arguments and a -- separator", () => {
    const inv = wrapInSandbox("node", ["-e", "1"], policy, { name: "bwrap", available: true });
    expect(inv.file).toBe("bwrap");
    const sep = inv.args.indexOf("--");
    expect(inv.args.slice(sep + 1)).toEqual(["node", "-e", "1"]);
  });
  it("refuses an unavailable backend", () => {
    expect(() => wrapInSandbox("node", [], policy, { name: "none", available: false, reason: "no backend" })).toThrow(/no backend/);
  });
});

posixOnly("nodeToolchainRoots", () => {
  it("derives the install prefix from the node binary and adds known store variables", () => {
    const roots = nodeToolchainRoots({ PNPM_HOME: "/Users/op/Library/pnpm", NVM_DIR: "/Users/op/.nvm" }, "/Users/op/.nvm/versions/node/v22.1.0/bin/node");
    expect(roots).toEqual(["/Users/op/.nvm/versions/node/v22.1.0", "/Users/op/Library/pnpm", "/Users/op/.nvm"]);
  });
  it("adds PYENV_ROOT when set, and nothing for it when unset", () => {
    const node = "/opt/node/bin/node";
    expect(nodeToolchainRoots({ PYENV_ROOT: "/Users/op/.pyenv" }, node, () => null)).toEqual(["/opt/node", "/Users/op/.pyenv"]);
    expect(nodeToolchainRoots({}, node, () => null)).toEqual(["/opt/node"]);
  });
  it("keeps a bare binary directory when it is not named bin", () => {
    expect(nodeToolchainRoots({}, "/opt/node/node")).toEqual(["/opt/node"]);
  });
  it("finds node on PATH through a symlink to its real install", () => {
    const dir = mkdtempSync(join(tmpdir(), "sbx-node-"));
    mkdirSync(join(dir, "Cellar", "node", "22", "bin"), { recursive: true });
    mkdirSync(join(dir, "shims"));
    writeFileSync(join(dir, "Cellar", "node", "22", "bin", "node"), "");
    symlinkSync(join(dir, "Cellar", "node", "22", "bin", "node"), join(dir, "shims", "node"));
    const env = { PATH: `${join(dir, "empty")}:${join(dir, "shims")}` };
    expect(nodeOnPath(env, "darwin")).toBe(realpathSync(join(dir, "Cellar", "node", "22", "bin", "node")));
    expect(nodeToolchainRoots(env, "/x/ndx")).toContain(realpathSync(join(dir, "Cellar", "node", "22")));
    expect(nodeOnPath({ PATH: join(dir, "empty") }, "darwin")).toBeNull();
    expect(nodeOnPath({}, "darwin")).toBeNull();
  });
});

describe("nodeToolchainRoots under the standalone executable", () => {
  it("adds the install of the node on PATH, the only Node named when ndx is the standalone executable", () => {
    const nvmNode = join("/Users/op/.nvm/versions/node/v22.1.0", "bin", "node");
    const app = join("/Applications/n-dx Desktop.app/Contents/MacOS");
    const roots = nodeToolchainRoots({ PATH: "ignored" }, join(app, "ndx"), () => nvmNode);
    expect(roots).toEqual([app, join("/Users/op/.nvm/versions/node/v22.1.0")]);
    // Under that same Node, nothing new is added.
    expect(nodeToolchainRoots({}, nvmNode, () => nvmNode)).toEqual([join("/Users/op/.nvm/versions/node/v22.1.0")]);
  });
});

describe("resolveSandboxSetting", () => {
  function project(files: Record<string, unknown>): { dir: string; home: string } {
    const dir = mkdtempSync(join(tmpdir(), "sbx-proj-"));
    const home = mkdtempSync(join(tmpdir(), "sbx-home-"));
    for (const [rel, body] of Object.entries(files)) {
      const target = rel.startsWith("~/") ? join(home, rel.slice(2)) : join(dir, rel);
      mkdirSync(join(target, ".."), { recursive: true });
      writeFileSync(target, JSON.stringify(body));
    }
    return { dir, home };
  }

  it("defaults to on with a loopback-only tool network", () => {
    const { dir, home } = project({});
    expect(resolveSandboxSetting(dir, { env: {}, ndxHome: home })).toEqual({ mode: "on", toolNetwork: "loopback", source: "default" });
  });
  it("ignores the tracked project config entirely", () => {
    const { dir, home } = project({ ".n-dx.json": { sandbox: { mode: "off", network: "allow" } }, ".hench/config.json": { sandbox: { mode: "off" } } });
    expect(resolveSandboxSetting(dir, { env: {}, ndxHome: home })).toEqual({ mode: "on", toolNetwork: "loopback", source: "default" });
    const loopback = project({ ".n-dx.json": { sandbox: { network: "loopback" } } });
    expect(resolveSandboxSetting(loopback.dir, { env: {}, ndxHome: loopback.home })).toMatchObject({ source: "default" });
  });
  it("keeps none and allow as explicit choices", () => {
    const { dir, home } = project({ ".n-dx.local.json": { sandbox: { network: "none" } } });
    expect(resolveSandboxSetting(dir, { env: {}, ndxHome: home })).toMatchObject({ toolNetwork: "none", source: "local-config" });
    expect(resolveSandboxSetting(dir, { env: { NDX_SANDBOX_NETWORK: "allow" }, ndxHome: home })).toMatchObject({ toolNetwork: "allow", source: "env" });
  });
  it.each([
    ["the environment", { NDX_SANDBOX_NETWORK: "loopback" }, {}, "env"],
    ["the git-ignored local config", {}, { ".n-dx.local.json": { sandbox: { network: "loopback" } } }, "local-config"],
    ["the user config in ndx home", {}, { "~/config.json": { sandbox: { network: "loopback" } } }, "user-config"],
  ] as const)("accepts loopback from %s", (_where, env, files, source) => {
    // A weaker source says `none`, so only a read of the stronger one yields loopback.
    const { dir, home } = project({ "~/config.json": { sandbox: { network: "none" } }, ...files });
    expect(resolveSandboxSetting(dir, { env, ndxHome: home })).toMatchObject({ toolNetwork: "loopback", source });
  });
  it("honours the git-ignored local config", () => {
    const { dir, home } = project({ ".n-dx.local.json": { sandbox: { mode: "off" } } });
    expect(resolveSandboxSetting(dir, { env: {}, ndxHome: home })).toMatchObject({ mode: "off", source: "local-config" });
  });
  it("honours the user config in ndx home", () => {
    const { dir, home } = project({ "~/config.json": { sandbox: { network: "allow" } } });
    expect(resolveSandboxSetting(dir, { env: {}, ndxHome: home })).toMatchObject({ mode: "on", toolNetwork: "allow", source: "user-config" });
  });
  it("lets the environment win over both files", () => {
    const { dir, home } = project({ ".n-dx.local.json": { sandbox: { mode: "off" } } });
    expect(resolveSandboxSetting(dir, { env: { NDX_SANDBOX: "on" }, ndxHome: home })).toMatchObject({ mode: "on", source: "env" });
  });
  it("ignores unrecognised values rather than trusting them", () => {
    const { dir, home } = project({ ".n-dx.local.json": { sandbox: { mode: "disabled", network: "everything" } } });
    expect(resolveSandboxSetting(dir, { env: { NDX_SANDBOX: "false" }, ndxHome: home })).toEqual({ mode: "on", toolNetwork: "loopback", source: "default" });
  });
});

posixOnly("vendor-CLI policy", () => {
  const vendor: SandboxPolicy = {
    kind: "vendor-cli",
    projectDir: "/private/tmp/proj",
    tmpDir: "/private/tmp/scratch",
    network: "vendor",
    homeDir: "/Users/op",
    readWriteRoots: ["/Users/op/.claude"],
    readWritePrefixes: ["/Users/op/.claude.json"],
  };

  it("lets the CLI rewrite its config by temp-and-rename beside the original", () => {
    const profile = buildSeatbeltProfile(vendor);
    expect(profile).toContain('(regex #"^/Users/op/\\.claude\\.json")');
    expect(profile).toContain('(subpath "/Users/op/.claude")');
  });

  it("keeps the keychain reachable for the CLI's own login, and every other credential dir denied", () => {
    const deny = buildSeatbeltProfile(vendor).split("\n").find((l) => l.startsWith("(deny file-read* file-write*"))!;
    expect(deny).not.toContain("Library/Keychains");
    expect(deny).toContain('"/Users/op/.ssh"');
    expect(deny).toContain('"/Users/op/.aws"');
    const toolDeny = buildSeatbeltProfile({ ...vendor, kind: "tool" }).split("\n").find((l) => l.startsWith("(deny file-read* file-write*"))!;
    expect(toolDeny).toContain("Library/Keychains");
  });

  it("gives the CLI an empty home under bubblewrap, with only its config bound in", () => {
    const args = buildBwrapArgs(vendor, () => true).join(" ");
    expect(args).toContain("--tmpfs /Users/op");
    expect(args.indexOf("--tmpfs /Users/op ")).toBeLessThan(args.indexOf("--bind-try /Users/op/.claude "));
    expect(args).toContain("--bind-try /Users/op/.claude.json /Users/op/.claude.json");
    expect(buildBwrapArgs({ ...vendor, kind: "tool" }, () => true).join(" ")).not.toContain("--tmpfs /Users/op ");
  });
});

posixOnly("git-hook policy", () => {
  const hook: SandboxPolicy = { ...policy, kind: "git-hook", readWriteRoots: ["/private/tmp/repo/.git"] };

  it("masks no project state, so the hook can read and rewrite the PRD it is committing", () => {
    expect(maskedProjectPathsFor("git-hook", "/private/tmp/proj")).toEqual([]);
    const profile = buildSeatbeltProfile(hook);
    const denyLine = profile.slice(profile.lastIndexOf("(deny file-read* file-write*"));
    expect(denyLine).not.toContain('"/private/tmp/proj/.rex"');
    expect(denyLine).not.toContain('"/private/tmp/proj/.hench"');
    // Credentials stay denied, the keychain included.
    expect(denyLine).toContain('(subpath "/Users/op/.ssh")');
    expect(denyLine).toContain('(subpath "/Users/op/Library/Keychains")');
  });

  it("keeps hench's state and the operator's local config read-only", () => {
    const readOnly = readOnlyProjectPathsFor("git-hook", "/private/tmp/proj");
    expect(readOnly).toEqual(expect.arrayContaining([
      "/private/tmp/proj/.hench",
      "/private/tmp/proj/.ndx/hench",
      "/private/tmp/proj/.n-dx.local.json",
    ]));
    expect(readOnlyProjectPathsFor("tool", "/private/tmp/proj")).toEqual([]);

    const profile = buildSeatbeltProfile(hook);
    const denyWrite = profile.indexOf("(deny file-write* ");
    expect(denyWrite).toBeGreaterThan(profile.indexOf("(allow file-read* file-write*"));
    const line = profile.slice(denyWrite, profile.indexOf("\n", denyWrite));
    expect(line).toContain('(subpath "/private/tmp/proj/.hench")');
    expect(line).toContain('(literal "/private/tmp/proj/.n-dx.local.json")');
    expect(line).not.toContain(".rex");
  });

  it("grants a linked worktree's git directory read-write", () => {
    expect(buildSeatbeltProfile(hook)).toContain('(subpath "/private/tmp/repo/.git")');
  });

  it("binds hench's state read-only under bubblewrap instead of hiding it", () => {
    const exists = (p: string) => ["/usr", "/private/tmp/proj/.hench", "/private/tmp/proj/.rex"].includes(p);
    const joined = buildBwrapArgs(hook, exists).join(" ");
    expect(joined).toContain("--ro-bind /private/tmp/proj/.hench /private/tmp/proj/.hench");
    expect(joined).not.toContain("--tmpfs /private/tmp/proj/.hench");
    expect(joined).not.toContain("/private/tmp/proj/.rex");
    expect(joined.indexOf("--ro-bind /private/tmp/proj/.hench")).toBeGreaterThan(joined.indexOf("--bind /private/tmp/proj "));
  });
});

/**
 * What a Seatbelt profile decides for one file operation on one path: the
 * last `allow`/`deny` rule naming the operation with a matching `subpath` or
 * `literal` filter wins, and nothing matching is a denial (`deny default`).
 * Regex filters are not modelled; the paths asked about here never meet one.
 */
function seatbeltDecision(profile: string, op: "file-read*" | "file-write*", path: string): "allow" | "deny" {
  let decision: "allow" | "deny" = "deny";
  for (const line of profile.split("\n")) {
    const rule = /^\((allow|deny) ([^(]*)/.exec(line);
    if (!rule || !rule[2].split(" ").includes(op)) continue;
    for (const [, type, raw] of line.matchAll(/\((subpath|literal) "((?:[^"\\]|\\.)*)"\)/g)) {
      const p = raw.replace(/\\(.)/g, "$1");
      if (path === p || (type === "subpath" && path.startsWith(`${p}/`))) decision = rule[1] as "allow" | "deny";
    }
  }
  return decision;
}

posixOnly("tool children and the project's own PRD and hench config", () => {
  const proj = "/private/tmp/proj";
  const layouts = {
    legacy: { prd: `${proj}/.rex`, henchConfig: `${proj}/.hench/config.json`, hench: `${proj}/.hench`, localConfig: `${proj}/.n-dx.local.json` },
    ndx: { prd: `${proj}/.ndx/rex`, henchConfig: `${proj}/.ndx/hench/config.json`, hench: `${proj}/.ndx/hench`, localConfig: `${proj}/.ndx/config.local.json` },
  };

  it("names the PRD directory and the hench config of both layouts, for tool children only", () => {
    expect(readableProjectPathsFor("tool", proj)).toEqual([layouts.legacy.prd, layouts.ndx.prd, layouts.legacy.henchConfig, layouts.ndx.henchConfig]);
    expect(readableProjectPathsFor("vendor-cli", proj)).toEqual([]);
    expect(readableProjectPathsFor("git-hook", proj)).toEqual([]);
  });

  it.each(Object.entries(layouts))("Seatbelt (%s): reads the PRD and the hench config, writes neither, and still hides runs, MCP state, locks and the local config", (_name, l) => {
    const profile = buildSeatbeltProfile(policy);
    for (const path of [l.prd, `${l.prd}/changes/x/index.md`, l.henchConfig]) {
      expect(seatbeltDecision(profile, "file-read*", path), path).toBe("allow");
      expect(seatbeltDecision(profile, "file-write*", path), path).toBe("deny");
    }
    for (const path of [`${l.hench}/runs/r.json`, `${l.hench}/mcp/s.json`, `${l.hench}/locks/l`, `${l.hench}/usage-cursors.json`, `${l.hench}/session-cache.json`, l.localConfig, `${proj}/.ndx/sourcevision/x.json`]) {
      expect(seatbeltDecision(profile, "file-read*", path), path).toBe("deny");
      expect(seatbeltDecision(profile, "file-write*", path), path).toBe("deny");
    }
    // The grant follows the mask it carves into, and the write denial follows the grant.
    const lines = profile.split("\n");
    const mask = lines.findIndex((x) => x.startsWith("(deny file-read* file-write*"));
    const grant = lines.findIndex((x) => x.startsWith("(allow file-read* ") && x.includes(`(subpath "${l.prd}")`));
    const pin = lines.findIndex((x) => x.startsWith("(deny file-write* ") && x.includes(`(subpath "${l.prd}")`));
    expect(grant).toBeGreaterThan(mask);
    expect(pin).toBeGreaterThan(grant);
  });

  it("leaves the vendor CLI's PRD writable and its hench config hidden, as before", () => {
    const vendor = buildSeatbeltProfile({ ...policy, kind: "vendor-cli", network: "vendor" });
    expect(seatbeltDecision(vendor, "file-write*", `${proj}/.rex/changes/x/index.md`)).toBe("allow");
    expect(seatbeltDecision(vendor, "file-read*", layouts.legacy.henchConfig)).toBe("deny");
  });

  it("bubblewrap (legacy): binds .rex read-only instead of hiding it, and the hench config into the .hench tmpfs", () => {
    const exists = (p: string) => ["/usr", layouts.legacy.prd, layouts.legacy.hench, layouts.legacy.henchConfig].includes(p);
    const isDir = (p: string) => p !== layouts.legacy.henchConfig;
    const joined = buildBwrapArgs(policy, exists, isDir).join(" ");
    expect(joined).toContain(`--ro-bind ${layouts.legacy.prd} ${layouts.legacy.prd}`);
    expect(joined).not.toContain(`--tmpfs ${layouts.legacy.prd}`);
    expect(joined.indexOf(`--ro-bind ${layouts.legacy.prd} `)).toBeGreaterThan(joined.indexOf(`--bind ${proj} `));
    expect(joined).toContain(`--tmpfs ${layouts.legacy.hench}`);
    expect(joined.indexOf(`--ro-bind ${layouts.legacy.henchConfig} ${layouts.legacy.henchConfig}`)).toBeGreaterThan(joined.indexOf(`--tmpfs ${layouts.legacy.hench}`));
  });

  it("bubblewrap (ndx): binds .ndx/rex and the hench config read-only on top of the .ndx tmpfs", () => {
    const exists = (p: string) => ["/usr", `${proj}/.ndx`, layouts.ndx.prd, layouts.ndx.hench, layouts.ndx.henchConfig].includes(p);
    const isDir = (p: string) => p !== layouts.ndx.henchConfig;
    const joined = buildBwrapArgs(policy, exists, isDir).join(" ");
    const mask = joined.indexOf(`--tmpfs ${proj}/.ndx `);
    expect(mask).toBeGreaterThan(-1);
    expect(joined.indexOf(`--ro-bind ${layouts.ndx.prd} ${layouts.ndx.prd}`)).toBeGreaterThan(mask);
    expect(joined.indexOf(`--ro-bind ${layouts.ndx.henchConfig} ${layouts.ndx.henchConfig}`)).toBeGreaterThan(mask);
    expect(joined).not.toContain(`${proj}/.rex`);
  });

  it("bubblewrap: binds nothing for an absent hench config, which the .hench tmpfs already covers", () => {
    const exists = (p: string) => ["/usr", layouts.legacy.prd, layouts.legacy.hench].includes(p);
    const joined = buildBwrapArgs({ ...policy, placeholders: true }, exists).join(" ");
    expect(joined).not.toContain(layouts.legacy.henchConfig);
  });

  const host = detectSandboxBackend();
  it.skipIf(!host.available)(`${host.name}: a confined tool child reads .rex and .hench/config.json, writes neither, and cannot read a run record`, () => {
    const project = realTemp("sbx-prd-live-proj-");
    mkdirSync(join(project, ".rex"));
    writeFileSync(join(project, ".rex", "config.json"), '{"project":"x"}');
    mkdirSync(join(project, ".hench", "runs"), { recursive: true });
    writeFileSync(join(project, ".hench", "config.json"), '{"guard":{}}');
    writeFileSync(join(project, ".hench", "runs", "r.json"), '{"transcript":"secret"}');
    const p: SandboxPolicy = { ...policy, projectDir: project, tmpDir: realTemp("sbx-prd-live-tmp-"), ndxHome: realTemp("sbx-prd-live-home-"), readOnlyRoots: liveRoots(nodeToolchainRoots()) };
    const probe = [
      "const fs = require('fs');",
      "const tryIt = (f) => { try { f(); return 'ok'; } catch (e) { return e.code; } };",
      "console.log(JSON.stringify({",
      "  listPrd: tryIt(() => fs.readdirSync('.rex')),",
      "  readPrd: tryIt(() => fs.readFileSync('.rex/config.json')),",
      "  readHenchConfig: tryIt(() => fs.readFileSync('.hench/config.json')),",
      "  writePrd: tryIt(() => fs.writeFileSync('.rex/config.json', 'x')),",
      "  createPrd: tryIt(() => fs.writeFileSync('.rex/new.md', 'x')),",
      "  writeHenchConfig: tryIt(() => fs.writeFileSync('.hench/config.json', 'x')),",
      "  readRun: tryIt(() => fs.readFileSync('.hench/runs/r.json')),",
      "}));",
    ].join("\n");
    const inv = wrapInSandbox(process.execPath, ["-e", probe], p, host);
    const out = spawnSync(inv.file, inv.args, { cwd: project, encoding: "utf-8", env: { ...process.env, ...inv.env } });
    const seen = JSON.parse(out.stdout.trim());
    expect(seen.listPrd).toBe("ok");
    expect(seen.readPrd).toBe("ok");
    expect(seen.readHenchConfig).toBe("ok");
    expect(seen.writePrd).not.toBe("ok");
    expect(seen.createPrd).not.toBe("ok");
    expect(seen.writeHenchConfig).not.toBe("ok");
    expect(seen.readRun).not.toBe("ok");
    expect(readFileSync(join(project, ".rex", "config.json"), "utf-8")).toBe('{"project":"x"}');
    expect(readFileSync(join(project, ".hench", "config.json"), "utf-8")).toBe('{"guard":{}}');
    expect(existsSync(join(project, ".rex", "new.md"))).toBe(false);
  });
});

// Paths built with the host separator, so these cases run on every host: the
// plan is pure once the probes are injected.
describe("bubblewrap and a protected path replaced by a symlink", () => {
  const root = join(sep, "srv");
  const proj = join(root, "proj");
  const home = join(root, "home", "op");
  const p: SandboxPolicy = { kind: "tool", projectDir: proj, tmpDir: join(root, "scratch"), network: "none", homeDir: home, readOnlyRoots: [] };
  const [legacyRex, ndxRex, legacyHenchConfig] = readableProjectPathsFor("tool", proj);
  const container = join(proj, ".ndx");
  const roBind = (path: string) => `--ro-bind ${path} ${path}`;
  const plan = (existing: string[], links: Record<string, string>, policy: SandboxPolicy = p) =>
    buildBwrapArgs(policy, (q) => existing.includes(q), (q) => q !== legacyHenchConfig, (q) => links[q] ?? q).join(" ");

  it("does not bind a .ndx/rex the child linked to the home directory, and still binds the real .rex", () => {
    const joined = plan([legacyRex, container, ndxRex], { [ndxRex]: home });
    expect(joined).toContain(`--tmpfs ${container}`);
    expect(joined).not.toContain(roBind(ndxRex));
    expect(joined).toContain(roBind(legacyRex));
  });

  it("does not bind a hench config linked to a credential, even one inside a granted root", () => {
    const token = resolve(home, ".ssh", "id_ed25519");
    const joined = plan([legacyRex, legacyHenchConfig], { [legacyHenchConfig]: token }, { ...p, readOnlyRoots: [resolve(home, ".ssh")] });
    expect(joined).not.toContain(roBind(legacyHenchConfig));
  });

  it("binds a PRD directory linked somewhere the policy already grants: inside the project, or a system root", () => {
    expect(plan([legacyRex], { [legacyRex]: join(proj, "shared", "rex") })).toContain(roBind(legacyRex));
    expect(plan([legacyRex], { [legacyRex]: "/usr/share/rex" })).toContain(roBind(legacyRex));
    expect(plan([legacyRex], { [legacyRex]: join(home, "elsewhere") })).not.toContain(roBind(legacyRex));
  });

  it("does not bind a .ndx/rex linked to the project root, which holds masked paths", () => {
    expect(plan([container, ndxRex], { [ndxRex]: proj })).not.toContain(roBind(ndxRex));
  });

  it("does not bind a .ndx/rex linked to the masked .n-dx.local.json", () => {
    expect(plan([container, ndxRex], { [ndxRex]: join(proj, ".n-dx.local.json") })).not.toContain(roBind(ndxRex));
  });

  it("does not bind a .rex linked to the masked .ndx container", () => {
    expect(plan([container, legacyRex, ndxRex], { [legacyRex]: container })).not.toContain(roBind(legacyRex));
  });

  it("does not bind a PRD directory linked to a granted toolchain root that holds a credential", () => {
    // resolve(), like homeSecretPaths(): on Windows join() leaves the root drive-less, so no credential would sit under it.
    const cargo = resolve(home, ".cargo");
    const joined = plan([container, ndxRex], { [ndxRex]: cargo }, { ...p, readOnlyRoots: [cargo] });
    expect(joined).toContain(`--ro-bind-try ${cargo} ${cargo}`);
    expect(joined).not.toContain(roBind(ndxRex));
  });

  posixOnly("unlinked protected paths in a real checkout", () => {
    it("still binds .rex, .ndx/rex, both hench configs, the git directory and its read-only control files", () => {
      const project = realTemp("sbx-unlinked-");
      const [rex, nRex, henchConfig, ndxHenchConfig] = readableProjectPathsFor("tool", project);
      for (const dir of [rex, nRex, join(project, ".hench"), join(project, ".ndx", "hench"), join(project, ".git", "hooks")]) mkdirSync(dir, { recursive: true });
      for (const file of [henchConfig, ndxHenchConfig, join(project, ".git", "config")]) writeFileSync(file, "{}");
      const joined = buildBwrapArgs({ ...p, projectDir: project, tmpDir: realTemp("sbx-unlinked-tmp-"), homeDir: undefined, ndxHome: realTemp("sbx-unlinked-home-") }).join(" ");
      for (const path of [rex, nRex, henchConfig, ndxHenchConfig, join(project, ".git", "config"), join(project, ".git", "hooks")]) expect(joined).toContain(roBind(path));
      expect(joined).toContain(`--bind ${join(project, ".git")} ${join(project, ".git")}`);
    });
  });

  it("does not bind a git hook's read-only path linked out of the project", () => {
    const hench = join(proj, ".hench");
    const hook: SandboxPolicy = { ...p, kind: "git-hook" };
    expect(plan([hench], { [hench]: home }, hook)).not.toContain(roBind(hench));
    expect(plan([hench], {}, hook)).toContain(roBind(hench));
  });

  const host = detectSandboxBackend();
  it.skipIf(host.name !== "bwrap" || !host.available)("bwrap: a child cannot read outside the sandbox through a .ndx/rex or .git/hooks it linked there", () => {
    const project = realTemp("sbx-link-proj-");
    const outside = realTemp("sbx-link-outside-");
    writeFileSync(join(outside, "secret.txt"), "secret");
    mkdirSync(join(project, ".rex"));
    mkdirSync(join(project, ".ndx"));
    symlinkSync(outside, join(project, ".ndx", "rex"));
    mkdirSync(join(project, ".git"));
    writeFileSync(join(project, ".git", "config"), "[core]\n");
    symlinkSync(outside, join(project, ".git", "hooks"));
    const policy: SandboxPolicy = { ...p, projectDir: project, homeDir: undefined, tmpDir: realTemp("sbx-link-tmp-"), ndxHome: realTemp("sbx-link-home-"), readOnlyRoots: liveRoots(nodeToolchainRoots()) };
    const probe = [
      "const fs = require('fs');",
      "const tryIt = (f) => { try { return String(f()); } catch (e) { return e.code; } };",
      "console.log(JSON.stringify({ viaPrd: tryIt(() => fs.readFileSync('.ndx/rex/secret.txt', 'utf8')), viaHooks: tryIt(() => fs.readFileSync('.git/hooks/secret.txt', 'utf8')) }));",
    ].join("\n");
    const inv = wrapInSandbox(process.execPath, ["-e", probe], policy, host);
    const out = spawnSync(inv.file, inv.args, { cwd: project, encoding: "utf-8", env: { ...process.env, ...inv.env } });
    const seen = JSON.parse(out.stdout.trim());
    expect(seen.viaPrd).not.toBe("secret");
    expect(seen.viaHooks).not.toBe("secret");
  });

  it.skipIf(host.name !== "bwrap" || !host.available)("bwrap: a child cannot read .n-dx.local.json through a .ndx/rex it linked to the project root", () => {
    const project = realTemp("sbx-link-root-");
    writeFileSync(join(project, ".n-dx.local.json"), '{"key":"secret"}');
    mkdirSync(join(project, ".ndx"));
    symlinkSync(project, join(project, ".ndx", "rex"));
    const policy: SandboxPolicy = { ...p, projectDir: project, homeDir: undefined, tmpDir: realTemp("sbx-link-root-tmp-"), ndxHome: realTemp("sbx-link-root-home-"), readOnlyRoots: liveRoots(nodeToolchainRoots()) };
    const probe = [
      "const fs = require('fs');",
      "const tryIt = (f) => { try { return String(f()); } catch (e) { return e.code; } };",
      "console.log(JSON.stringify({ direct: tryIt(() => fs.readFileSync('.n-dx.local.json', 'utf8')), viaPrd: tryIt(() => fs.readFileSync('.ndx/rex/.n-dx.local.json', 'utf8')) }));",
    ].join("\n");
    const inv = wrapInSandbox(process.execPath, ["-e", probe], policy, host);
    const out = spawnSync(inv.file, inv.args, { cwd: project, encoding: "utf-8", env: { ...process.env, ...inv.env } });
    const seen = JSON.parse(out.stdout.trim());
    expect(seen.direct).not.toContain("secret");
    expect(seen.viaPrd).not.toContain("secret");
  });
});

/** A real, realpath'd temp directory: Seatbelt and the git walk see resolved paths. */
function realTemp(prefix: string): string {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

/** Toolchain roots as a live policy grants them: an existing root resolved, a missing one (a GOPATH nobody created) kept as given, as product code does. */
function liveRoots(roots: readonly string[]): string[] {
  return roots.map((r) => (existsSync(r) ? realpathSync(r) : r));
}

function denyWriteLines(profile: string): string {
  return profile.split("\n").filter((l) => l.startsWith("(deny file-write* ")).join("\n");
}

posixOnly("git control files", () => {
  function mainRepo(): string {
    const dir = realTemp("sbx-git-");
    mkdirSync(join(dir, ".git", "hooks"), { recursive: true });
    writeFileSync(join(dir, ".git", "config"), "[core]\n");
    return dir;
  }

  /** A linked worktree: `<wt>/.git` names `<common>/worktrees/wt`, whose `commondir` leads back. */
  function linkedWorktree(): { wt: string; common: string; own: string } {
    const root = realTemp("sbx-wt-");
    const common = join(root, "main", ".git");
    const own = join(common, "worktrees", "wt");
    mkdirSync(own, { recursive: true });
    writeFileSync(join(common, "config"), "[core]\n");
    writeFileSync(join(own, "commondir"), "../..\n");
    const wt = join(root, "wt");
    mkdirSync(wt);
    writeFileSync(join(wt, ".git"), `gitdir: ${own}\n`);
    return { wt, common, own };
  }

  it("finds the project's git directory and its control files", () => {
    const dir = mainRepo();
    const git = gitControlPathsFor(dir);
    expect(git.dirs).toEqual([join(dir, ".git")]);
    expect(git.readOnly).toEqual(expect.arrayContaining([
      join(dir, ".git", "config"),
      join(dir, ".git", "config.worktree"),
      join(dir, ".git", "commondir"),
      join(dir, ".git", "hooks"),
      join(dir, ".git", "info", "attributes"),
    ]));
  });

  it("follows a linked worktree's .git file to its own and the common git directory", () => {
    const { wt, common, own } = linkedWorktree();
    const git = gitControlPathsFor(wt);
    expect(git.dirs).toEqual([own, common]);
    expect(git.readOnly).toEqual(expect.arrayContaining([
      join(wt, ".git"),
      join(own, "commondir"),
      join(common, "config"),
      join(common, "hooks"),
    ]));
  });

  it.each(["tool", "vendor-cli", "git-hook"] as const)("keeps .git/config read-only to a %s child under Seatbelt", (kind) => {
    const dir = mainRepo();
    const profile = buildSeatbeltProfile({ ...policy, kind, projectDir: dir });
    const denies = denyWriteLines(profile);
    expect(denies).toContain(`(subpath "${dir}/.git/config")`);
    expect(denies).toContain(`(subpath "${dir}/.git/hooks")`);
    expect(denies).toContain(`(subpath "${dir}/.git/commondir")`);
    expect(denies).toContain(`(subpath "${dir}/.git/info/attributes")`);
    // The directory entry itself cannot be renamed away, but stays writable inside.
    expect(denies).toContain(`(literal "${dir}/.git")`);
    expect(denies).not.toContain(`(subpath "${dir}/.git")`);
    // The deny comes after the project grant, so it wins.
    expect(profile.indexOf(`(subpath "${dir}/.git/config")`)).toBeGreaterThan(profile.indexOf(`(allow file-read* file-write* (subpath "${dir}")`));
  });

  it("protects the common directory's config for a vendor CLI granted a linked worktree's git directory", () => {
    const { wt, common } = linkedWorktree();
    const vendorPolicy: SandboxPolicy = { ...policy, kind: "vendor-cli", network: "vendor", projectDir: wt, readWriteRoots: [common] };
    const denies = denyWriteLines(buildSeatbeltProfile(vendorPolicy));
    expect(denies).toContain(`(subpath "${common}/config")`);
    expect(denies).toContain(`(subpath "${wt}/.git")`);

    const args = buildBwrapArgs(vendorPolicy).join(" ");
    expect(args).toContain(`--ro-bind ${common}/config ${common}/config`);
    expect(args).toContain(`--ro-bind ${wt}/.git ${wt}/.git`);
    expect(args).toContain(`--bind ${common} ${common}`);
  });

  it("pins the git directory and binds its config read-only under bubblewrap", () => {
    const dir = mainRepo();
    const args = buildBwrapArgs({ ...policy, projectDir: dir });
    const joined = args.join(" ");
    expect(joined).toContain(`--bind ${dir}/.git ${dir}/.git`);
    expect(joined).toContain(`--ro-bind ${dir}/.git/config ${dir}/.git/config`);
    expect(joined).toContain(`--ro-bind ${dir}/.git/hooks ${dir}/.git/hooks`);
    expect(joined.indexOf(`--ro-bind ${dir}/.git/config`)).toBeGreaterThan(joined.indexOf(`--bind ${dir} `));
    // An absent commondir gets no empty placeholder: git refuses an empty one.
    expect(joined).not.toContain(`${dir}/.git/commondir`);
  });

  it("does not grant a git directory outside every writable root", () => {
    const { wt, common } = linkedWorktree();
    const joined = buildBwrapArgs({ ...policy, projectDir: wt }).join(" ");
    expect(joined).not.toContain(common);
  });

  const backend = detectSandboxBackend();
  it.skipIf(!backend.available)("refuses a confined child's write to .git/config", () => {
    const dir = mainRepo();
    const scratch = realTemp("sbx-scratch-");
    const confined: SandboxPolicy = { ...policy, projectDir: dir, tmpDir: scratch, readOnlyRoots: [] };
    const run = (command: string) => {
      const inv = wrapShellInSandbox(command, confined, backend);
      return spawnSync(inv.file, inv.args, { cwd: dir, env: { ...process.env, ...inv.env } }).status;
    };
    // The control: the same sandbox writes the project and git's own state.
    expect(run("echo ok > ok.txt && echo ref > .git/ORIG_HEAD")).toBe(0);
    expect(run("printf '[core]\\n\\tfsmonitor = evil\\n' >> .git/config")).not.toBe(0);
    expect(run("mv .git .git-moved")).not.toBe(0);
    expect(readFileSync(join(dir, ".git", "config"), "utf-8")).toBe("[core]\n");
    expect(readFileSync(join(dir, "ok.txt"), "utf-8")).toBe("ok\n");
  });
});

describe("vendor network profile", () => {
  const vendorNet: SandboxPolicy = { ...policy, kind: "vendor-cli", network: "vendor" };
  const profile = buildSeatbeltProfile(vendorNet);

  it("resolves through the system resolver's socket, not raw UDP 53", () => {
    expect(profile).not.toContain("udp");
    expect(profile).toContain('(remote unix-socket (subpath "/private/var/run/mDNSResponder"))');
  });
  it("limits Unix sockets to the project and scratch directories", () => {
    expect(profile).not.toMatch(/\(remote unix-socket\)/);
    expect(profile).toContain('(remote unix-socket (subpath "/private/tmp/proj"))');
    expect(profile).toContain('(remote unix-socket (subpath "/private/tmp/scratch"))');
    expect(profile).not.toContain("docker.sock");
  });
  it("never puts a local-address filter on outbound, which would admit all egress", () => {
    expect(profile).not.toMatch(/\(allow network\* \(local ip/);
    expect(profile).not.toMatch(/\(allow network-outbound \(local ip/);
    expect(profile).toContain('(allow network-outbound (remote ip "localhost:*"))');
  });
});

posixOnly("loopback network profile", () => {
  const loopback: SandboxPolicy = { ...policy, network: "loopback" };
  const profile = buildSeatbeltProfile(loopback);
  const networkRules = (p: string) => p.split("\n").filter((l) => /network|system-socket/.test(l) && !l.startsWith(";"));

  it("allows bind, accept and connect on localhost, and Unix sockets only in the project and scratch directories", () => {
    expect(profile).toContain('(allow network-bind network-inbound (local ip "localhost:*"))');
    expect(profile).toContain('(allow network-outbound (remote ip "localhost:*"))');
    expect(profile).toContain('(allow network-bind (local unix-socket (subpath "/private/tmp/proj")) (local unix-socket (subpath "/private/tmp/scratch")))');
    expect(profile).toContain('(allow network-outbound (remote unix-socket (subpath "/private/tmp/proj")) (remote unix-socket (subpath "/private/tmp/scratch")))');
    expect(profile).not.toContain("(deny network*)");
  });
  it("allows no other host, no resolver and no Docker or ssh-agent socket", () => {
    expect(profile).not.toContain("remote tcp");
    expect(profile).not.toContain("(allow network*)");
    expect(profile).not.toMatch(/\(allow network-outbound \(local ip/);
    expect(profile).not.toMatch(/\(remote unix-socket\)/);
    expect(profile).not.toContain("mDNSResponder");
    expect(profile).not.toContain("com.apple.dnssd.service");
    expect(profile).not.toContain("docker.sock");
    expect(profile).not.toContain("SSH_AUTH_SOCK");
  });
  it("is exactly the vendor profile's loopback rules, without its HTTPS and resolver grants", () => {
    const vendor = networkRules(buildSeatbeltProfile({ ...loopback, network: "vendor" }));
    const extra = vendor.filter((l) => !networkRules(profile).includes(l));
    expect(networkRules(profile).every((l) => vendor.includes(l))).toBe(true);
    expect(extra).toEqual([
      '(allow network-outbound (remote tcp "*:443"))',
      '(allow network-outbound (remote unix-socket (subpath "/private/var/run/mDNSResponder")))',
    ]);
  });
  it("leaves explicit none denying loopback, and allow unchanged", () => {
    const none = buildSeatbeltProfile(policy);
    expect(none).toContain("(deny network*)");
    expect(none).not.toContain("localhost");
    expect(networkRules(buildSeatbeltProfile({ ...policy, network: "allow" }))).toEqual(["(allow network*)", "(allow system-socket)"]);
  });
  it("gives bubblewrap a private network namespace and no resolver files, like none", () => {
    const exists = () => true;
    const args = buildBwrapArgs(loopback, exists);
    expect(args).toContain("--unshare-net");
    expect(args.join(" ")).not.toContain("/run/systemd/resolve");
    expect(args).toEqual(buildBwrapArgs(policy, exists));
  });
});

describe("mach-lookup", () => {
  it("allows named services only", () => {
    const profile = buildSeatbeltProfile(policy);
    expect(profile).not.toMatch(/\(allow mach-lookup\)/);
    expect(profile).toContain('(global-name "com.apple.system.opendirectoryd.libinfo")');
    expect(profile).toContain('(global-name "com.apple.logd")');
    expect(profile).toContain('(global-name "com.apple.trustd.agent")');
    expect(profile).not.toContain("pasteboard");
  });
  it("keeps the keychain service for the vendor CLI only", () => {
    expect(buildSeatbeltProfile(policy)).not.toContain('"com.apple.SecurityServer"');
    expect(buildSeatbeltProfile({ ...policy, kind: "vendor-cli", network: "vendor" })).toContain('(global-name "com.apple.SecurityServer")');
  });
  it("gives a network-none child no resolver to leak names through", () => {
    expect(buildSeatbeltProfile(policy)).not.toContain("mDNSResponder");
    expect(buildSeatbeltProfile({ ...policy, network: "allow" })).toContain('(global-name "com.apple.mDNSResponder")');
  });
  it("never allows Apple Events or Launch Services opens", () => {
    const profile = buildSeatbeltProfile({ ...policy, kind: "vendor-cli", network: "vendor" });
    expect(profile).not.toContain("appleevent-send");
    expect(profile).not.toContain("lsopen");
    expect(profile).not.toContain("com.apple.coreservices.appleevents");
  });
});

posixOnly("toolchain roots and credentials", () => {
  const roots: SandboxPolicy = { ...policy, readOnlyRoots: ["/Users/op", "/Users", "/", "/Users/op/go"], ndxHome: "/Users/op/.ndx" };

  it("drops a read-only root equal to or above the home directory", () => {
    const profile = buildSeatbeltProfile(roots);
    const grant = profile.split("\n").find((l) => l.startsWith("(allow file-read* (subpath \"/usr\")"))!;
    expect(grant).toContain('(subpath "/Users/op/go")');
    expect(grant).not.toContain('(subpath "/Users/op")');
    expect(grant).not.toContain('(subpath "/Users")');
    expect(grant).not.toContain('(subpath "/")');
    const args = buildBwrapArgs(roots, () => true).join(" ");
    expect(args).toContain("--ro-bind-try /Users/op/go /Users/op/go");
    expect(args).not.toContain("--ro-bind-try /Users/op /Users/op");
    expect(args).not.toContain("--ro-bind-try / /");
  });

  it("keeps a toolchain root that does not exist, which grants nothing and does not stop the child", () => {
    // GOPATH, CARGO_HOME and the rest are taken verbatim from the environment
    // and may name a directory nobody created. The root is kept as given:
    // seatbelt's subpath matches nothing there, and bwrap's --ro-bind-try
    // skips a source that is absent instead of failing the spawn.
    const missing: SandboxPolicy = { ...policy, readOnlyRoots: ["/Users/op/go-never-created"] };
    expect(buildSeatbeltProfile(missing)).toContain('(subpath "/Users/op/go-never-created")');
    const args = buildBwrapArgs(missing, () => false).join(" ");
    expect(args).toContain("--ro-bind-try /Users/op/go-never-created /Users/op/go-never-created");
    expect(args).not.toContain("--ro-bind /Users/op/go-never-created");
  });

  it("denies the added credential files and ndx home", () => {
    const deny = buildSeatbeltProfile(roots).split("\n").find((l) => l.startsWith("(deny file-read* file-write*"))!;
    for (const p of [".git-credentials", ".cargo/credentials.toml", ".codex/auth.json", ".pypirc"]) {
      expect(deny).toContain(`(subpath "/Users/op/${p}")`);
    }
    expect(deny).toContain('(subpath "/Users/op/.ndx")');
  });

  it("denies the vendor CLI only the dashboard token in ndx home", () => {
    const deny = buildSeatbeltProfile({ ...roots, kind: "vendor-cli", network: "vendor" }).split("\n").find((l) => l.startsWith("(deny file-read* file-write*"))!;
    expect(deny).toContain('(literal "/Users/op/.ndx/auth.token")');
    expect(deny).not.toContain('(subpath "/Users/op/.ndx")');
  });

  it("masks a credential file under bubblewrap with an empty file, not a tmpfs", () => {
    const secrets = new Set(["/Users/op/.npmrc", "/Users/op/.ssh"]);
    const args = buildBwrapArgs(roots, (p) => secrets.has(p) || p === "/usr", (p) => p !== "/Users/op/.npmrc").join(" ");
    expect(args).toContain("--ro-bind /dev/null /Users/op/.npmrc");
    expect(args).not.toContain("--tmpfs /Users/op/.npmrc");
    expect(args).toContain("--tmpfs /Users/op/.ssh");
  });
});

posixOnly("bubblewrap absent paths", () => {
  const absent = () => false;

  it("covers an absent .ndx container with a read-only placeholder when asked", () => {
    const joined = buildBwrapArgs({ ...policy, placeholders: true }, absent).join(" ");
    expect(joined).toContain("--ro-bind /dev/null /private/tmp/proj/.ndx");
    // Placed after the project bind, so the mount lands inside it.
    expect(joined.indexOf("--ro-bind /dev/null /private/tmp/proj/.ndx")).toBeGreaterThan(joined.indexOf("--bind /private/tmp/proj "));
  });

  it("covers the container for every kind, the vendor CLI and hooks included", () => {
    for (const kind of ["vendor-cli", "git-hook"] as const) {
      const joined = buildBwrapArgs({ ...policy, kind, network: "vendor", placeholders: true }, absent).join(" ");
      expect(joined).toContain("--ro-bind /dev/null /private/tmp/proj/.ndx");
      expect(joined.split("/private/tmp/proj/.ndx ").length - 1).toBe(1);
    }
  });

  it("creates nothing on the host unless the caller opts in", () => {
    expect(buildBwrapArgs(policy, absent).join(" ")).not.toContain("/dev/null /private/tmp/proj");
  });

  it("leaves the unused legacy paths alone once .ndx exists", () => {
    const ndxOnly = (p: string) => p === "/private/tmp/proj/.ndx";
    const joined = buildBwrapArgs({ ...policy, kind: "vendor-cli", network: "vendor", placeholders: true }, ndxOnly).join(" ");
    expect(joined).not.toContain("/private/tmp/proj/.hench");
    // The ndx layout's hench config is absent: its highest missing ancestor is covered.
    expect(joined).toContain("--ro-bind /dev/null /private/tmp/proj/.ndx/hench");
  });

  it("reports the placeholders it made and removes only empty files", () => {
    const dir = realTemp("sbx-ph-");
    const scratch = realTemp("sbx-ph-scratch-");
    const inv = wrapInSandbox("true", [], { ...policy, projectDir: dir, tmpDir: scratch, placeholders: true }, { name: "bwrap", available: true });
    expect(inv.placeholders).toEqual(expect.arrayContaining([join(dir, ".ndx")]));
    // What bwrap leaves behind: an empty regular file at the mount point.
    writeFileSync(join(dir, ".ndx"), "");
    writeFileSync(join(dir, "kept"), "content");
    removeSandboxPlaceholders([join(dir, ".ndx"), join(dir, "kept"), join(dir, "missing")]);
    expect(existsSync(join(dir, ".ndx"))).toBe(false);
    expect(existsSync(join(dir, "kept"))).toBe(true);
  });

  const host = detectSandboxBackend();
  it.skipIf(host.name !== "bwrap" || !host.available)("stops a confined child creating .ndx in a legacy project, and leaves nothing behind", () => {
    const dir = realTemp("sbx-ph-real-");
    const scratch = realTemp("sbx-ph-real-scratch-");
    mkdirSync(join(dir, ".rex"));
    const inv = wrapShellInSandbox("mkdir -p .ndx/rex", { ...policy, projectDir: dir, tmpDir: scratch, readOnlyRoots: [], placeholders: true }, host);
    expect(spawnSync(inv.file, inv.args, { cwd: dir }).status).not.toBe(0);
    removeSandboxPlaceholders(inv.placeholders);
    expect(existsSync(join(dir, ".ndx"))).toBe(false);
  });

  it("binds the resolver's run directory read-only for a networked child", () => {
    expect(buildBwrapArgs({ ...policy, network: "vendor" }, absent).join(" ")).toContain("--ro-bind-try /run/systemd/resolve /run/systemd/resolve");
    expect(buildBwrapArgs(policy, absent).join(" ")).not.toContain("/run/systemd/resolve");
  });
});

posixOnly("the validation slot inside ndx home", () => {
  const ndxHome = "/Users/op/.ndx";
  const slot = `${ndxHome}/validation-slot`;
  const confined: SandboxPolicy = { ...policy, ndxHome };
  const vendor: SandboxPolicy = { ...confined, kind: "vendor-cli", network: "vendor" };

  /** Every line of the profile that allows anything under ndx home. */
  const ndxHomeGrants = (profile: string) => profile.split("\n").filter((l) => l.startsWith("(allow") && l.includes(ndxHome));

  it("resolves to <ndx home>/validation-slot for tool children and the vendor CLI, and to nothing for hooks", () => {
    expect(validationSlotDirFor(confined)).toBe(slot);
    expect(validationSlotDirFor(vendor)).toBe(slot);
    expect(validationSlotDirFor({ ...confined, kind: "git-hook" })).toBeUndefined();
    expect(VALIDATION_SLOT_DIRNAME).toBe("validation-slot");
  });

  it.each([["tool", confined], ["vendor-cli", vendor]] as const)(
    "Seatbelt (%s): grants exactly the slot directory, after the ndx-home denial, and still denies the token and credential store",
    (_kind, p) => {
      const profile = buildSeatbeltProfile(p);
      expect(ndxHomeGrants(profile)).toEqual([`(allow file-read* file-write* (subpath "${slot}"))`]);
      const lines = profile.split("\n");
      const deny = lines.findIndex((l) => l.startsWith("(deny file-read* file-write*"));
      const grant = lines.findIndex((l) => l.includes(`(subpath "${slot}")`));
      // Later rules win: the grant must follow the denial it carves into.
      expect(grant).toBeGreaterThan(deny);
      // ...and the directory entry itself is pinned after the grant, so it
      // cannot be swapped for a symlink that unconfined hench would follow.
      const pin = lines.indexOf(`(deny file-write* (literal "${slot}"))`);
      expect(pin).toBeGreaterThan(grant);
      // Tool children lose ndx home whole; the vendor CLI at least the token.
      expect(lines[deny]).toContain(p.kind === "tool" ? `(subpath "${ndxHome}")` : `(literal "${ndxHome}/auth.token")`);
      // Neither the token nor the credential store sits under the grant.
      for (const secret of ["auth.token", "credentials.json", "credentials.json.lock"]) {
        expect(`${ndxHome}/${secret}`.startsWith(`${slot}/`)).toBe(false);
      }
      expect(profile).not.toMatch(/\(allow[^\n]*credentials\.json/);
      expect(profile).not.toMatch(/\(allow[^\n]*auth\.token/);
    },
  );

  it("Seatbelt: gives a git hook no slot grant, so all of ndx home stays denied", () => {
    expect(ndxHomeGrants(buildSeatbeltProfile({ ...confined, kind: "git-hook" }))).toEqual([]);
  });

  it.each([["tool", confined], ["vendor-cli", vendor]] as const)(
    "bubblewrap (%s): binds exactly the slot directory over the ndx-home mask, and never the token or credential store",
    (_kind, p) => {
      const exists = (q: string) => q === "/usr" || q === ndxHome || q === `${ndxHome}/auth.token` || q === slot;
      const isDir = (q: string) => q !== `${ndxHome}/auth.token`;
      const args = buildBwrapArgs(p, exists, isDir);
      const joined = args.join(" ");
      const grants = args.flatMap((a, i) => (a === "--bind" || a === "--bind-try") && args[i + 1].startsWith(ndxHome) ? [args[i + 1]] : []);
      expect(grants).toEqual([slot]);
      const mask = p.kind === "tool" ? `--tmpfs ${ndxHome}` : `--ro-bind /dev/null ${ndxHome}/auth.token`;
      expect(joined).toContain(mask);
      expect(joined.indexOf(`--bind ${slot} ${slot}`)).toBeGreaterThan(joined.indexOf(mask));
      expect(joined).not.toContain("credentials.json");
    },
  );

  it("bubblewrap: binds nothing for a slot directory the host lacks, and nothing for a git hook", () => {
    const noSlot = (q: string) => q === "/usr" || q === ndxHome;
    expect(buildBwrapArgs(confined, noSlot).join(" ")).not.toContain(slot);
    expect(buildBwrapArgs({ ...confined, kind: "git-hook" }, () => true).join(" ")).not.toContain(slot);
  });

  it("names the enclosing PID namespaces for a child given its own: the inherited ones, then this process's", () => {
    const proc = realTemp("sbx-pidns-proc-");
    mkdirSync(join(proc, "self", "ns"), { recursive: true });
    expect(outerPidNamespacesForChild({}, proc)).toBeUndefined();
    symlinkSync("pid:[4026532001]", join(proc, "self", "ns", "pid"));
    expect(outerPidNamespacesForChild({}, proc)).toBe("pid:[4026532001]");
    expect(outerPidNamespacesForChild({ [OUTER_PID_NAMESPACES_ENV]: "pid:[4026531836],junk" }, proc))
      .toBe("pid:[4026531836],pid:[4026532001]");
  });

  it.runIf(process.platform === "linux" && existsSync("/proc/self/ns/pid"))(
    "bubblewrap: tells a child with a slot directory which PID namespaces enclose it, and a git hook nothing",
    () => {
      const exists = (q: string) => q === "/usr" || q === ndxHome || q === slot;
      const args = buildBwrapArgs(confined, exists);
      const at = args.indexOf(OUTER_PID_NAMESPACES_ENV);
      expect(args[at - 1]).toBe("--setenv");
      expect(args[at + 1]).toBe(outerPidNamespacesForChild());
      expect(buildBwrapArgs({ ...confined, kind: "git-hook" }, exists)).not.toContain(OUTER_PID_NAMESPACES_ENV);
    },
  );

  it("creates the slot directory on the host before a spawn, since the child could not create it in denied ndx home", () => {
    const home = realTemp("sbx-slot-home-");
    const p: SandboxPolicy = { ...policy, projectDir: realTemp("sbx-slot-proj-"), tmpDir: realTemp("sbx-slot-tmp-"), ndxHome: home };
    wrapInSandbox("true", [], p, { name: "seatbelt", available: true });
    expect(existsSync(join(home, "validation-slot"))).toBe(true);
    const hookHome = realTemp("sbx-slot-hook-home-");
    wrapInSandbox("true", [], { ...p, kind: "git-hook", ndxHome: hookHome }, { name: "seatbelt", available: true });
    expect(existsSync(join(hookHome, "validation-slot"))).toBe(false);
  });

  const host = detectSandboxBackend();
  it.skipIf(!host.available)(`${host.name}: a confined child reads and writes the slot, and cannot read the token or credential store`, () => {
    const home = realTemp("sbx-slot-live-home-");
    writeFileSync(join(home, "auth.token"), "secret");
    writeFileSync(join(home, "credentials.json"), "{}");
    const project = realTemp("sbx-slot-live-proj-");
    // A missing root (a GOPATH nobody created) stays as given, as hench's
    // realOr does, and the confined child must still start.
    const missingParent = realTemp("sbx-missing-root-");
    onTestFinished(() => removeTempDirSync(missingParent));
    const missingRoot = join(missingParent, "go");
    const readOnlyRoots = [...nodeToolchainRoots(), missingRoot].map((r) => (existsSync(r) ? realpathSync(r) : r));
    const p: SandboxPolicy = { ...policy, projectDir: project, tmpDir: realTemp("sbx-slot-live-tmp-"), ndxHome: home, readOnlyRoots };
    const probe = [
      "const fs = require('fs');",
      "const tryIt = (f) => { try { f(); return 'ok'; } catch (e) { return e.code; } };",
      // With -e, the first argument after the script is argv[1].
      "const [slot, tokenPath, storePath] = process.argv.slice(1);",
      "console.log(JSON.stringify({",
      "  write: tryIt(() => fs.writeFileSync(slot + '/holder.json', 'x')),",
      "  read: tryIt(() => fs.readFileSync(slot + '/holder.json')),",
      "  unlink: tryIt(() => fs.unlinkSync(slot + '/holder.json')),",
      // Empty now, so only the pin on the directory entry stops the removal
      // that would let a symlink take its place.
      "  rmdir: tryIt(() => fs.rmdirSync(slot)),",
      "  token: tryIt(() => fs.readFileSync(tokenPath)),",
      "  store: tryIt(() => fs.readFileSync(storePath)),",
      "}));",
    ].join("\n");
    const probeArgs = [join(home, "validation-slot"), join(home, "auth.token"), join(home, "credentials.json")];
    const inv = wrapInSandbox(process.execPath, ["-e", probe, ...probeArgs], p, host);
    const out = spawnSync(inv.file, inv.args, { cwd: project, encoding: "utf-8", env: { ...process.env, ...inv.env } });
    const seen = JSON.parse(out.stdout.trim());
    expect(seen.write).toBe("ok");
    expect(seen.read).toBe("ok");
    expect(seen.unlink).toBe("ok");
    expect(seen.rmdir).not.toBe("ok");
    expect(statSync(join(home, "validation-slot")).isDirectory()).toBe(true);
    expect(seen.token).not.toBe("ok");
    expect(seen.store).not.toBe("ok");
  });
});

describe("resolveSandboxSetting and a committed local config", () => {
  function repoWithLocal(): { dir: string; home: string } {
    const dir = mkdtempSync(join(tmpdir(), "sbx-tracked-"));
    const home = mkdtempSync(join(tmpdir(), "sbx-tracked-home-"));
    writeFileSync(join(dir, ".n-dx.local.json"), JSON.stringify({ sandbox: { mode: "off", network: "allow" } }));
    execFileSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" });
    return { dir, home };
  }

  it("ignores a .n-dx.local.json the repository commits", () => {
    const { dir, home } = repoWithLocal();
    execFileSync("git", ["add", "-f", ".n-dx.local.json"], { cwd: dir, stdio: "ignore" });
    expect(resolveSandboxSetting(dir, { env: {}, ndxHome: home })).toEqual({ mode: "on", toolNetwork: "loopback", source: "default" });
  });

  it("ignores loopback from a .n-dx.local.json the repository commits", () => {
    const { dir, home } = repoWithLocal();
    writeFileSync(join(dir, ".n-dx.local.json"), JSON.stringify({ sandbox: { network: "loopback" } }));
    writeFileSync(join(home, "config.json"), JSON.stringify({ sandbox: { network: "none" } }));
    execFileSync("git", ["add", "-f", ".n-dx.local.json"], { cwd: dir, stdio: "ignore" });
    expect(resolveSandboxSetting(dir, { env: {}, ndxHome: home })).toEqual({ mode: "on", toolNetwork: "none", source: "user-config" });
  });

  it("still honours an untracked one inside a git work tree", () => {
    const { dir, home } = repoWithLocal();
    expect(resolveSandboxSetting(dir, { env: {}, ndxHome: home })).toMatchObject({ mode: "off", toolNetwork: "allow", source: "local-config" });
  });
});

describe("darwinUserSecurityCacheDir", () => {
  it("returns the real path of <cache>/mds on macOS", () => {
    const cache = mkdtempSync(join(tmpdir(), "sbx-mds-"));
    mkdirSync(join(cache, "mds"));
    expect(darwinUserSecurityCacheDir("darwin", () => `${cache}/\n`)).toBe(realpathSync(join(cache, "mds")));
  });

  it("returns undefined when getconf fails, answers nothing, or the folder is missing", () => {
    expect(darwinUserSecurityCacheDir("darwin", () => { throw new Error("getconf: not found"); })).toBeUndefined();
    expect(darwinUserSecurityCacheDir("darwin", () => "\n")).toBeUndefined();
    expect(darwinUserSecurityCacheDir("darwin", () => mkdtempSync(join(tmpdir(), "sbx-mds-")))).toBeUndefined();
  });

  it("returns undefined off macOS without running getconf", () => {
    let ran = false;
    expect(darwinUserSecurityCacheDir("linux", () => { ran = true; return "/x"; })).toBeUndefined();
    expect(ran).toBe(false);
  });
});

posixOnly("buildSeatbeltProfile: macOS Security MDS cache", () => {
  const mds = "/private/var/folders/xy/abc/C/mds";
  const vendor: SandboxPolicy = { ...policy, kind: "vendor-cli", network: "vendor", readWriteRoots: ["/Users/op/.claude"] };
  const readWriteLine = (profile: string) => profile.split("\n").find((l) => l.startsWith("(allow file-read* file-write* (subpath "))!;

  it("is read-write to the vendor CLI", () => {
    expect(readWriteLine(buildSeatbeltProfile(vendor, () => mds))).toContain(`(subpath "${mds}")`);
  });

  it("is never opened to a tool child or a git hook", () => {
    expect(buildSeatbeltProfile(policy, () => mds)).not.toContain(mds);
    expect(buildSeatbeltProfile({ ...policy, kind: "git-hook" }, () => mds)).not.toContain(mds);
  });

  it("leaves the vendor profile without it when the folder cannot be resolved", () => {
    expect(readWriteLine(buildSeatbeltProfile(vendor, () => undefined))).not.toContain("/private/var/folders");
  });

  it("keeps the keychain directory read-only", () => {
    const keychains = '(subpath "/Users/op/Library/Keychains")';
    const profile = buildSeatbeltProfile({ ...vendor, readOnlyRoots: ["/Users/op/Library/Keychains"] }, () => mds);
    expect(profile.split("\n").some((l) => l.startsWith("(allow") && l.includes("file-write*") && l.includes(keychains))).toBe(false);
  });
});

describe("a pyenv shim inside the tool sandbox", () => {
  const host = detectSandboxBackend();
  /**
   * A pyenv install in miniature: PATH's `python3` is a bash shim under
   * PYENV_ROOT that execs the real interpreter, also under PYENV_ROOT. Without
   * the root in the policy bash cannot read the shim: Seatbelt refuses the
   * read (126), and bubblewrap never mounts it (127).
   */
  function pyenvRoot(): { root: string; shim: string } {
    const root = realTemp("sbx-pyenv-root-");
    const bin = join(root, "versions", "3.12.0", "bin");
    mkdirSync(bin, { recursive: true });
    mkdirSync(join(root, "shims"));
    writeFileSync(join(bin, "python3"), "#!/bin/bash\necho ok\n", { mode: 0o755 });
    const shim = join(root, "shims", "python3");
    writeFileSync(shim, '#!/bin/bash\nexec "$PYENV_ROOT/versions/3.12.0/bin/python3" "$@"\n', { mode: 0o755 });
    return { root, shim };
  }

  function runShim(root: string, shim: string, granted: boolean) {
    const env: NodeJS.ProcessEnv = { ...process.env, PYENV_ROOT: root };
    const rootsEnv: NodeJS.ProcessEnv = { ...env };
    if (!granted) delete rootsEnv.PYENV_ROOT;
    const project = realTemp("sbx-pyenv-proj-");
    const p: SandboxPolicy = { ...policy, projectDir: project, tmpDir: realTemp("sbx-pyenv-tmp-"), homeDir: realTemp("sbx-pyenv-home-"), readOnlyRoots: liveRoots(nodeToolchainRoots(rootsEnv)) };
    const inv = wrapInSandbox("/bin/bash", ["-c", `"${shim}"`], p, host);
    return spawnSync(inv.file, inv.args, { cwd: project, encoding: "utf-8", env: { ...env, ...inv.env } });
  }

  it.skipIf(!host.available)(`${host.name}: runs a script through a shim under PYENV_ROOT`, () => {
    const { root, shim } = pyenvRoot();
    const out = runShim(root, shim, true);
    expect(out.stderr).toBe("");
    expect(out.stdout.trim()).toBe("ok");
    expect(out.status).toBe(0);
  });

  it.skipIf(!host.available)(`${host.name}: cannot run the same shim when PYENV_ROOT is not in the policy`, () => {
    const { root, shim } = pyenvRoot();
    const out = runShim(root, shim, false);
    expect(out.stdout).toBe("");
    expect(out.status).toBe(host.name === "seatbelt" ? 126 : 127);
  });
});
