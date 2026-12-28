import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { verifyCodeSignature } from "../../src/main/hub-launch.js";
import {
  ANY_LOCATION_ENV,
  anyLocationAllowed,
  appBundlePath,
  appLocationProblem,
  codesignVerifyArgs,
  isSealedMacApp,
  recordedTeamId,
  sealedNdxEnv,
} from "../../src/main/sealed-app.js";

describe("the sealed Mac app", () => {
  it("is the packaged app on macOS only; Windows and source checkouts keep the usual lookup", () => {
    expect(isSealedMacApp({ isPackaged: true, platform: "darwin" })).toBe(true);
    expect(isSealedMacApp({ isPackaged: false, platform: "darwin" })).toBe(false);
    expect(isSealedMacApp({ isPackaged: true, platform: "win32" })).toBe(false);
  });

  it("starts its ndx without what makes Node or the dynamic linker load other code", () => {
    const env = sealedNdxEnv({
      PATH: "/usr/bin",
      HOME: "/Users/me",
      NODE_EXTRA_CA_CERTS: "/etc/corp.pem",
      NODE_OPTIONS: "--require /tmp/evil.js",
      NODE_PATH: "/tmp",
      NODE_REPL_EXTERNAL_MODULE: "/tmp/repl.js",
      NODE_COMPILE_CACHE: "/tmp/cache",
      DYLD_INSERT_LIBRARIES: "/tmp/evil.dylib",
      dyld_library_path: "/tmp",
      NDX_BIN: "/tmp/ndx",
      NDX_EXE_CACHE: "/tmp/runtime",
    });
    // A corporate CA is trust configuration, not code: kept.
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/Users/me", NODE_EXTRA_CA_CERTS: "/etc/corp.pem" });
  });

  it("checks the whole bundle, and on a Developer ID build that its own team signed it", () => {
    expect(appBundlePath("/Applications/n-dx Desktop.app/Contents/Resources")).toBe("/Applications/n-dx Desktop.app");
    expect(codesignVerifyArgs("/A.app", null)).toEqual(["--verify", "--deep", "--strict", "/A.app"]);
    const args = codesignVerifyArgs("/A.app", "ABCDE12345");
    expect(args.slice(0, 4)).toEqual(["--verify", "--deep", "--strict", "-R"]);
    expect(args[4]).toMatch(/^=anchor apple generic and .*certificate leaf\[subject\.OU\] = "ABCDE12345"$/);
    expect(args[5]).toBe("/A.app");
    expect(() => codesignVerifyArgs("/A.app", 'X" or true')).toThrow(/not a team ID/);
  });

  it("reads the team package:mac recorded, and nothing malformed", () => {
    expect(recordedTeamId({ ndxDesktop: { releaseSigned: true, teamId: "ABCDE12345" } })).toBe("ABCDE12345");
    expect(recordedTeamId({ ndxDesktop: { releaseSigned: true } })).toBeNull();
    expect(recordedTeamId({ ndxDesktop: { teamId: "abc" } })).toBeNull();
    expect(recordedTeamId(null)).toBeNull();
  });

  it("starts no hub from a disk image, a translocated copy, Downloads or anywhere outside Applications", () => {
    expect(appLocationProblem("/Volumes/n-dx Desktop/n-dx Desktop.app", false)).toBe("disk-image");
    expect(appLocationProblem("/private/var/folders/x/AppTranslocation/1234/d/n-dx Desktop.app", false)).toBe("translocated");
    expect(appLocationProblem("/Users/me/Downloads/n-dx Desktop.app", false)).toBe("outside-applications");
    expect(appLocationProblem("/Applications/n-dx Desktop.app", true)).toBeNull();
    expect(appLocationProblem("/Users/me/Applications/n-dx Desktop.app", true)).toBeNull();
  });

  it("lets only an ad-hoc build skip the location rule, for the smoke test", () => {
    expect(anyLocationAllowed({ [ANY_LOCATION_ENV]: "1" }, false)).toBe(true);
    expect(anyLocationAllowed({ [ANY_LOCATION_ENV]: "1" }, true)).toBe(false);
    expect(anyLocationAllowed({ [ANY_LOCATION_ENV]: "true" }, false)).toBe(false);
    expect(anyLocationAllowed({}, false)).toBe(false);
  });

  it.runIf(process.platform === "darwin")("fails codesign's check of something unsigned, with codesign's words", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ndx-codesign-"));
    try {
      const file = join(dir, "unsigned");
      writeFileSync(file, "not code");
      const result = await verifyCodeSignature(codesignVerifyArgs(file, null));
      expect(result.ok).toBe(false);
      expect(result).toMatchObject({ timedOut: false, reason: expect.any(String) });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
