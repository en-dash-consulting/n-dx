import { describe, expect, it } from "vitest";

import {
  MIN_NDX_VERSION,
  NDX_INSTALL_COMMAND,
  NDX_UPDATE_COMMAND,
  NODE_INSTALL_COMMAND,
  appChangedNotice,
  appCheckFailedNotice,
  appLocationNotice,
  compareVersions,
  hubVersionWarning,
  isSupportedNdxVersion,
  parseVersion,
  setupNotice,
  startFailedNotice,
  unresponsiveNotice,
  type NdxProbe,
} from "../../src/shared/setup-model.js";

const START = "ndx start .";
const READY: NdxProbe = {
  ndx: { path: "/Users/me/.nvm/versions/node/v22.12.0/bin/ndx", source: "login-shell" },
  problem: null,
  node: { path: "/Users/me/.nvm/versions/node/v22.12.0/bin/node", version: "v22.12.0" },
  ndxVersion: "1.0.1",
};

describe("versions", () => {
  it("parses plain, v-prefixed and prerelease versions out of command output", () => {
    expect(parseVersion("1.0.1")).toEqual({ major: 1, minor: 0, patch: 1, prerelease: null });
    expect(parseVersion("v22.12.0\n")).toEqual({ major: 22, minor: 12, patch: 0, prerelease: null });
    expect(parseVersion("ndx 1.1.0-beta.2 (dev)")).toEqual({ major: 1, minor: 1, patch: 0, prerelease: "beta.2" });
    expect(parseVersion("command not found")).toBeNull();
    expect(parseVersion("1.2")).toBeNull();
  });

  it("orders numerically by part, a prerelease before its release", () => {
    const v = (s: string) => parseVersion(s)!;
    expect(compareVersions(v("1.10.0"), v("1.9.9"))).toBeGreaterThan(0);
    expect(compareVersions(v("0.10.5"), v("1.0.0"))).toBeLessThan(0);
    expect(compareVersions(v("1.0.0"), v("1.0.0"))).toBe(0);
    expect(compareVersions(v("1.0.0-rc.1"), v("1.0.0"))).toBeLessThan(0);
    expect(compareVersions(v("1.0.0"), v("1.0.0-rc.1"))).toBeGreaterThan(0);
    expect(compareVersions(v("1.0.0-alpha"), v("1.0.0-beta"))).toBeLessThan(0);
  });

  it("holds n-dx to the declared floor", () => {
    expect(isSupportedNdxVersion(MIN_NDX_VERSION)).toBe(true);
    expect(isSupportedNdxVersion("1.0.1")).toBe(true);
    expect(isSupportedNdxVersion("2.0.0")).toBe(true);
    expect(isSupportedNdxVersion("0.10.5")).toBe(false);
    expect(isSupportedNdxVersion("1.0.0-beta.1")).toBe(false);
    expect(isSupportedNdxVersion("unknown")).toBeNull();
  });
});

describe("setupNotice: one state, one next step", () => {
  it("is hub-stopped when ndx and Node are fine: Start Hub first, the terminal command as the alternative", () => {
    const notice = setupNotice(READY, START);
    expect(notice).toMatchObject({ kind: "hub-stopped", command: START, actions: ["start-hub", "retry"] });
    expect(notice.lines.join(" ")).toContain(READY.ndx!.path);
  });

  it("asks for Node first when none was found — ndx and its installer both need it", () => {
    const notice = setupNotice({ ndx: null, problem: null, node: null, ndxVersion: null }, START);
    expect(notice).toMatchObject({ kind: "node-missing", command: NODE_INSTALL_COMMAND, actions: ["retry"] });
    expect(setupNotice({ ...READY, node: { path: "/usr/local/bin/node", version: null } }, START).kind).toBe("node-missing");
  });

  it("installs the unversioned formula: node@<major> is keg-only and leaves node off PATH", () => {
    expect(NODE_INSTALL_COMMAND).toBe("brew install node");
  });

  it("is node-old below Node 22, naming the version found", () => {
    const notice = setupNotice({ ...READY, node: { path: "/usr/local/bin/node", version: "v20.11.1" } }, START);
    expect(notice).toMatchObject({ kind: "node-old", command: NODE_INSTALL_COMMAND });
    expect(notice.lines.join(" ")).toContain("20.11.1");
  });

  it("is ndx-missing with the install command, and offers Choose ndx", () => {
    const notice = setupNotice({ ...READY, ndx: null, ndxVersion: null }, START);
    expect(notice).toMatchObject({ kind: "ndx-missing", command: NDX_INSTALL_COMMAND, actions: ["retry", "choose-ndx"] });
  });

  it("names an unusable NDX_BIN or saved choice", () => {
    const problem = 'NDX_BIN is set to "/nope", which is not an executable file.';
    expect(setupNotice({ ...READY, ndx: null, ndxVersion: null, problem }, START).lines).toContain(problem);
  });

  it("treats an ndx that does not report a version as not working", () => {
    expect(setupNotice({ ...READY, ndxVersion: null }, START)).toMatchObject({ kind: "ndx-missing", command: NDX_INSTALL_COMMAND });
  });

  it("is ndx-old below the floor, with the update command", () => {
    const notice = setupNotice({ ...READY, ndxVersion: "0.10.5" }, START);
    expect(notice).toMatchObject({ kind: "ndx-old", command: NDX_UPDATE_COMMAND });
    expect(notice.lines.join(" ")).toContain(MIN_NDX_VERSION);
  });

  it("never offers Start Hub for a hub that is recorded but not answering", () => {
    expect(unresponsiveNotice("not answering")).toMatchObject({ kind: "hub-unresponsive", actions: ["retry"] });
    expect(startFailedNotice("exit code 1", START)).toMatchObject({ kind: "start-failed", command: START, actions: ["start-hub", "retry"] });
  });

  it("never installs: every command is for the user to run, not an action", () => {
    const probes: NdxProbe[] = [READY, { ...READY, node: null }, { ...READY, ndx: null }, { ...READY, ndxVersion: "0.9.0" }];
    for (const probe of probes) {
      for (const action of setupNotice(probe, START).actions) expect(["start-hub", "choose-ndx", "retry"]).toContain(action);
    }
  });
});

describe("setupNotice: the ndx built into the app", () => {
  const BUNDLED: NdxProbe = { ndx: { path: "C:\\Users\\me\\AppData\\Roaming\\n-dx Desktop\\ndx\\1.0.1\\ndx.exe", source: "bundled" }, problem: null, node: null, ndxVersion: "1.0.1" };

  it("never asks for Node.js or an install: it goes straight to Start Hub", () => {
    const notice = setupNotice(BUNDLED, START);
    expect(notice.kind).toBe("hub-stopped");
    expect(notice.actions[0]).toBe("start-hub");
    expect(notice.command).not.toBe(NODE_INSTALL_COMMAND);
    expect(notice.command).not.toBe(NDX_INSTALL_COMMAND);
  });

  it("says to download the app again, not to npm install, when its own ndx does not run", () => {
    const notice = setupNotice({ ...BUNDLED, ndxVersion: null }, START);
    expect(notice).toMatchObject({ kind: "ndx-missing", command: null, actions: ["retry", "choose-ndx"] });
    expect(notice.lines.join(" ")).toMatch(/Download n-dx Desktop again/);
  });
});

describe("setupNotice: the sealed Mac app", () => {
  const SEALED: NdxProbe = { ndx: { path: "/Applications/n-dx Desktop.app/Contents/MacOS/ndx", source: "bundled" }, problem: null, node: null, ndxVersion: "1.0.1" };

  it("never offers another ndx: its own missing or not running means downloading the app again", () => {
    for (const probe of [{ ...SEALED, ndxVersion: null }, { ndx: null, problem: "The n-dx built into this app is missing.", node: null, ndxVersion: null }]) {
      const notice = setupNotice(probe, START, { sealed: true });
      expect(notice).toMatchObject({ kind: "ndx-missing", command: null, actions: ["retry"] });
      expect(notice.lines.join(" ")).toMatch(/Download n-dx Desktop again/);
    }
    expect(setupNotice(SEALED, START, { sealed: true }).kind).toBe("hub-stopped");
  });

  it("says a changed app has been changed and starts nothing, joining a terminal's hub still allowed", () => {
    const notice = appChangedNotice("a sealed resource is missing or invalid");
    expect(notice).toMatchObject({ kind: "app-changed", command: null, actions: ["retry"] });
    expect(notice.lines.join(" ")).toMatch(/has been changed|no longer matches/);
    expect(notice.lines.join(" ")).toMatch(/Download n-dx Desktop again/);
    expect(appCheckFailedNotice("the check did not finish within 60 s").actions).toEqual(["retry"]);
  });

  it("asks to move the app to Applications before it starts a hub", () => {
    for (const problem of ["disk-image", "translocated", "outside-applications"] as const) {
      const notice = appLocationNotice(problem);
      expect(notice).toMatchObject({ kind: "app-location", title: "Move n-dx Desktop to Applications first" });
    }
  });
});

describe("hubVersionWarning", () => {
  it("is silent for a supported hub", () => {
    expect(hubVersionWarning("1.0.1")).toBeNull();
    expect(hubVersionWarning(MIN_NDX_VERSION)).toBeNull();
  });

  it("warns below the floor or with no version, saying how to update", () => {
    for (const version of ["0.10.4", null, "garbage"]) {
      const warning = hubVersionWarning(version);
      expect(warning).toContain(MIN_NDX_VERSION);
      expect(warning).toContain(NDX_UPDATE_COMMAND);
    }
    expect(hubVersionWarning("0.10.4")).toContain("0.10.4");
  });
});
