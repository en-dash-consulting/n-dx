import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { disableCwdCommandSearch, isBareCommandName, noCwdSearchEnv, pathOnlyEnv, resolveCommandOnPath } from "../../src/command-path.js";

/**
 * On Windows a bare-name spawn looks in its cwd before PATH, and relative PATH
 * entries resolve against that cwd, so a binary the project commits could run
 * in place of the operator's. The resolver walks only absolute PATH entries
 * outside the project.
 */

const isWindows = process.platform === "win32";

let root: string;
let projectDir: string;
let outsideBin: string;

/** An executable named `name` (with `.exe` on Windows) in `dir`. */
function plant(dir: string, name: string): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, isWindows ? `${name}.exe` : name);
  writeFileSync(file, "#!/bin/sh\n");
  chmodSync(file, 0o755);
  return file;
}

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-command-path-")));
  projectDir = join(root, "project");
  outsideBin = join(root, "tools", "bin");
  mkdirSync(projectDir);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("resolveCommandOnPath (host platform, real files)", () => {
  it("skips the project directory, PATH entries inside it, and relative entries", () => {
    plant(projectDir, "claude");
    plant(join(projectDir, "node_modules", ".bin"), "claude");
    plant(join(root, "rel"), "claude");
    const real = plant(outsideBin, "claude");
    const PATH = [projectDir, join(projectDir, "node_modules", ".bin"), "rel", ".", outsideBin].join(delimiter);

    // PATHEXT spells the extension (`.EXE`); Windows file names compare case-insensitively.
    const fold = (p: string | null) => (isWindows ? p?.toLowerCase() : p);
    expect(fold(resolveCommandOnPath("claude", { projectDir, env: { PATH } }))).toBe(fold(real));
  });

  it("returns null when the only match is inside the project", () => {
    plant(projectDir, "claude");
    const PATH = [projectDir, "."].join(delimiter);

    expect(resolveCommandOnPath("claude", { projectDir, env: { PATH } })).toBeNull();
  });

  it("returns a name with a directory part unchanged", () => {
    const named = join(projectDir, "bin", "claude");
    expect(resolveCommandOnPath(named, { projectDir, env: { PATH: "" } })).toBe(named);
  });
});

describe("resolveCommandOnPath (Windows rules, any host)", () => {
  const files = new Set([
    "C:\\proj\\claude.exe",
    "C:\\proj\\node_modules\\.bin\\pnpm.CMD",
    "D:\\tools\\pnpm",
    "D:\\tools\\pnpm.CMD",
    "D:\\tools\\claude.CMD",
    "E:\\other\\claude.exe",
  ]);
  const opts = (PATH: string, extra: { extensions?: string[] } = {}) => ({
    projectDir: "C:\\Proj",
    env: { Path: PATH, PATHEXT: ".COM;.EXE;.BAT;.CMD" },
    _platform: "win32" as const,
    _isExecutable: (p: string) => files.has(p),
    ...extra,
  });

  it("tries PATHEXT in order, never the extensionless script beside a shim", () => {
    expect(resolveCommandOnPath("pnpm", opts("D:\\tools"))).toBe("D:\\tools\\pnpm.CMD");
  });

  it("skips the project (compared case-insensitively) and relative entries", () => {
    const PATH = ["C:\\proj", "c:\\PROJ\\node_modules\\.bin", "node_modules\\.bin", ".", "D:\\tools"].join(";");
    expect(resolveCommandOnPath("pnpm", opts(PATH))).toBe("D:\\tools\\pnpm.CMD");
    expect(resolveCommandOnPath("claude", opts(PATH))).toBe("D:\\tools\\claude.CMD");
  });

  it("takes the extensions a shell-less spawn can run when asked", () => {
    const PATH = ["D:\\tools", "E:\\other"].join(";");
    expect(resolveCommandOnPath("claude", opts(PATH, { extensions: [".com", ".exe"] }))).toBe("E:\\other\\claude.exe");
  });

  it("accepts a quoted PATH entry", () => {
    expect(resolveCommandOnPath("pnpm", opts('"D:\\tools"'))).toBe("D:\\tools\\pnpm.CMD");
  });

  it("returns null when nothing outside the project matches", () => {
    expect(resolveCommandOnPath("claude", opts(["C:\\proj", "."].join(";")))).toBeNull();
  });
});

describe("pathOnlyEnv", () => {
  it("keeps only searched PATH entries and turns off the Windows cwd lookup", () => {
    const env = pathOnlyEnv(
      { Path: ["C:\\proj\\bin", ".", "D:\\tools"].join(";"), noDefaultCurrentDirectoryInExePath: undefined, KEEP: "1" },
      { projectDir: "C:\\proj", _platform: "win32" },
    );
    expect(env).toEqual({ Path: "D:\\tools", KEEP: "1", NoDefaultCurrentDirectoryInExePath: "1" });
  });
});

describe("noCwdSearchEnv", () => {
  it("sets the Windows cwd-lookup switch, replacing any spelling of it, and keeps PATH", () => {
    const input = { Path: ".;C:\proj\bin", nodefaultcurrentdirectoryinexepath: undefined, KEEP: "1" };
    expect(noCwdSearchEnv(input)).toEqual({ Path: ".;C:\proj\bin", KEEP: "1", NoDefaultCurrentDirectoryInExePath: "1" });
    expect(input).not.toHaveProperty("NoDefaultCurrentDirectoryInExePath");
  });
});

describe("disableCwdCommandSearch", () => {
  it("sets the switch on Windows when no spelling of it is present", () => {
    const env: NodeJS.ProcessEnv = { Path: "C:\\tools" };
    disableCwdCommandSearch(env, "win32");
    expect(env).toEqual({ Path: "C:\\tools", NoDefaultCurrentDirectoryInExePath: "1" });
  });

  it("leaves an existing value alone: Windows reads only that the variable exists", () => {
    const env: NodeJS.ProcessEnv = { nodefaultcurrentdirectoryinexepath: "0" };
    disableCwdCommandSearch(env, "win32");
    expect(env).toEqual({ nodefaultcurrentdirectoryinexepath: "0" });
  });

  it("changes nothing off Windows", () => {
    const env: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
    disableCwdCommandSearch(env, "linux");
    expect(env).toEqual({ PATH: "/usr/bin" });
  });
});

describe("isBareCommandName", () => {
  it("is true only for a name with no directory part", () => {
    expect(isBareCommandName("claude")).toBe(true);
    expect(isBareCommandName("pnpm.cmd")).toBe(true);
    expect(isBareCommandName("./claude")).toBe(false);
    expect(isBareCommandName("C:\\tools\\claude.exe")).toBe(false);
    expect(isBareCommandName("/usr/bin/claude")).toBe(false);
    expect(isBareCommandName("")).toBe(false);
  });
});
