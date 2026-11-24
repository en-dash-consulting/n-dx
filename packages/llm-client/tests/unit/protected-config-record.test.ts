import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  beginOwnConfigWrite,
  configRunHolder,
  holdConfigForRun,
  noteOwnConfigWrite,
  protectedConfigChangedSinceRun,
  protectedConfigRecordPath,
  recordProtectedConfig,
} from "../../src/protected-config-record.js";
import { writeHenchLocalSetting } from "../../src/hench-local-settings.js";

const PATHS = [".n-dx.json", ".n-dx.local.json", ".mcp.json"];

let dir: string;

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "protected-config-record-")));
  mkdirSync(join(dir, ".hench"));
  writeFileSync(join(dir, ".n-dx.json"), "{}\n");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("protectedConfigChangedSinceRun", () => {
  it("flags nothing before any run has recorded", () => {
    writeFileSync(join(dir, ".n-dx.local.json"), "{}");
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  });

  it("names a path created, changed or deleted since the record, never its content", () => {
    recordProtectedConfig(dir, PATHS);
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);

    writeFileSync(join(dir, ".n-dx.local.json"), '{"hench":{"guard":{"env":{"allow":["*"]}}}}');
    rmSync(join(dir, ".n-dx.json"));
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".n-dx.json", ".n-dx.local.json"]);
  });

  it("keeps flagging a path the run could not put back", () => {
    recordProtectedConfig(dir, PATHS, { unrestored: [".mcp.json"] });
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".mcp.json"]);
  });

  it("reports an unreadable record by its own path", () => {
    recordProtectedConfig(dir, PATHS);
    writeFileSync(protectedConfigRecordPath(dir), "not json");
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".hench/locks/protected-config.json"]);
  });
});

describe("a run's hold on the config", () => {
  it("is seen while held and gone once released", () => {
    expect(configRunHolder(dir)).toBeNull();
    const release = holdConfigForRun(dir);
    expect(configRunHolder(dir)?.pid).toBe(process.pid);
    release();
    expect(configRunHolder(dir)).toBeNull();
  });

  it("is ignored once its process has exited", () => {
    const release = holdConfigForRun(dir);
    expect(configRunHolder(dir, () => false)).toBeNull();
    release();
  });
});

describe("n-dx's own writes", () => {
  it("move the record forward for the path they write", () => {
    recordProtectedConfig(dir, PATHS);
    noteOwnConfigWrite(dir, [join(dir, ".n-dx.json")], () => writeFileSync(join(dir, ".n-dx.json"), '{"web":{"port":4000}}'));
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  });

  it("do not launder a change someone else made before they began", () => {
    recordProtectedConfig(dir, PATHS);
    writeFileSync(join(dir, ".n-dx.local.json"), '{"hench":{"guard":{"env":{"allow":["*"]}}}}');
    noteOwnConfigWrite(dir, [join(dir, ".n-dx.local.json")], () =>
      writeFileSync(join(dir, ".n-dx.local.json"), '{"hench":{"guard":{"env":{"allow":["*"]}}},"web":{}}'));
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".n-dx.local.json"]);
  });

  it("leave paths outside the write alone", () => {
    recordProtectedConfig(dir, PATHS);
    const own = beginOwnConfigWrite(dir, [join(dir, ".n-dx.json")]);
    writeFileSync(join(dir, ".n-dx.json"), '{"a":1}');
    writeFileSync(join(dir, ".mcp.json"), "{}");
    own.finish();
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".mcp.json"]);
  });

  it("include writeHenchLocalSetting, the write hench config and the dashboard share", () => {
    recordProtectedConfig(dir, PATHS);
    writeHenchLocalSetting(dir, "apiKeyEnv", "MY_KEY");
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  });

  it("do nothing before any run has recorded", () => {
    noteOwnConfigWrite(dir, [join(dir, ".n-dx.json")], () => writeFileSync(join(dir, ".n-dx.json"), "{}"));
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  });
});
