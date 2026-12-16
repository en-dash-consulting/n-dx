import { describe, expect, it } from "vitest";

import { FUSE_SENTINEL, disableFuses, fusesStillOn, readFuses } from "../../scripts/electron-fuses.mjs";
import { ELECTRON_FRAMEWORK_BINARY } from "../../scripts/package-mac-model.mjs";

describe("disableFuses", () => {
  const wire = (fuses: string, version = 1) =>
    Buffer.concat([Buffer.from("MZ...head..."), Buffer.from(FUSE_SENTINEL, "latin1"), Buffer.from([version, fuses.length]), Buffer.from(fuses, "latin1"), Buffer.from("...tail")]);

  it("turns RunAsNode, NODE_OPTIONS and --inspect off and leaves every other fuse and byte alone", () => {
    const exe = wire("101100011");
    const out = disableFuses(exe);
    expect(readFuses(out)).toBe("000000011");
    expect(out.length).toBe(exe.length);
    expect(readFuses(exe)).toBe("101100011"); // the input is not modified
    expect(Buffer.compare(out.subarray(0, 12), exe.subarray(0, 12))).toBe(0);
  });

  it("refuses a missing, doubled or unknown wire, or a fuse it must turn off that was removed", () => {
    expect(() => disableFuses(Buffer.from("no wire here"))).toThrow(/no fuse wire/);
    expect(() => disableFuses(Buffer.concat([wire("1011"), wire("1011")]))).toThrow(/more than one/);
    expect(() => disableFuses(wire("1011", 2))).toThrow(/version 2/);
    expect(() => disableFuses(wire("1r11"))).not.toThrow();
    expect(() => disableFuses(wire("10r1"))).toThrow(/EnableNodeOptionsEnvironmentVariable/);
    expect(() => disableFuses(wire("101"))).toThrow(/EnableNodeCliInspectArguments/);
  });
});

describe("fusesStillOn", () => {
  const wire = (fuses: string) => Buffer.concat([Buffer.from(FUSE_SENTINEL, "latin1"), Buffer.from([1, fuses.length]), Buffer.from(fuses, "latin1")]);

  it("names each fuse the release must not ship on, so the workflow's check fails on it", () => {
    expect(fusesStillOn(wire("101100011"))).toEqual(["RunAsNode", "EnableNodeOptionsEnvironmentVariable", "EnableNodeCliInspectArguments"]);
    expect(fusesStillOn(wire("000000011"))).toEqual([]);
    expect(fusesStillOn(Buffer.from("no wire"))).toBeNull();
  });
});

describe("the Mac fuse wire", () => {
  it("is patched in the framework's real binary, not the symlink beside it", () => {
    expect(ELECTRON_FRAMEWORK_BINARY).toBe("Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework");
  });
});
