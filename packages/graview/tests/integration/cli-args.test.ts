/**
 * A graview flag that takes a value keeps it: the value is passed on with the
 * flag, never read as the project directory. Graview 0.1.59 gave `serve`
 * `--allow-origin <origin>`, and `mcp` takes `--remote-url <url>`.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { absolutePathFlags, main, VALUE_FLAGS } from "../../src/cli/index.js";
import { makeProject } from "../helpers/project.js";

let root: string;
let home: string;
let out: string[];

beforeEach(() => {
  root = makeProject();
  home = mkdtempSync(join(tmpdir(), "graview-args-home-"));
  vi.stubEnv("NDX_HOME", home);
  vi.stubEnv("NDX_CLI_PATH", "");
  out = [];
  vi.spyOn(console, "log").mockImplementation((line: unknown) => void out.push(String(line)));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const dir of [root, home]) rmSync(dir, { recursive: true, force: true });
});

/**
 * Every flag graview 0.4.14 reads a value for in check, describe, serve and
 * mcp, as its source reads them. Written out here rather than imported, so a
 * flag dropped from VALUE_FLAGS fails the test below.
 */
const GRAVIEW_0_4_14_VALUE_FLAGS = {
  check: ["--document", "--seed", "--system", "--previous", "--views", "--face"],
  describe: ["--document", "--views", "--as", "--place", "--seed", "--width", "--id"],
  serve: ["--document", "--port", "--host", "--data", "--sqlite", "--seed", "--site", "--allow-origin", "--defer-long-text"],
  mcp: ["--document", "--as", "--roles", "--header", "--remote-url", "--data", "--sqlite", "--seed", "--friction"],
};
const graviewValueFlags = [...new Set(Object.values(GRAVIEW_0_4_14_VALUE_FLAGS).flat())].sort();

describe("a graview flag's value", () => {
  it("VALUE_FLAGS holds exactly graview 0.4.14's value flags for check, describe, serve and mcp", () => {
    expect([...VALUE_FLAGS].sort()).toEqual(graviewValueFlags);
  });

  it.each(graviewValueFlags)("%s keeps its value, and the directory after it is the project", async (flag) => {
    expect(await main(["info", flag, "http://127.0.0.1:9999", root, "--json"])).toBe(0);
    expect((JSON.parse(out.join("\n")) as { projectRoot: string }).projectRoot).toBe(root);
  });
});

describe("a graview flag that names a file", () => {
  it("is made absolute against the project, since npx runs graview elsewhere", () => {
    const out = absolutePathFlags(["--previous", "old.json", "--views=views.js", "--face", "face", "--place", "home"], root);
    expect(out).toEqual(["--previous", join(root, "old.json"), `--views=${join(root, "views.js")}`, "--face", join(root, "face"), "--place", "home"]);
  });
});
