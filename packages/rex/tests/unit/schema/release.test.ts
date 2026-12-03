import { describe, it, expect } from "vitest";
import { compareReleases, isVersionRelease, releasePackage, releaseVersion, sameRelease, sameReleaseLine } from "../../../src/schema/release.js";

describe("release names", () => {
  it("reads the version behind a <package>@ or v prefix", () => {
    expect(releaseVersion("@n-dx/core@v0.8.0")).toBe("0.8.0");
    expect(releaseVersion("pkg@0.8.0")).toBe("0.8.0");
    expect(releaseVersion("V1.0")).toBe("1.0");
  });

  it("calls dotted numbers a version, and a codename or a quarter not", () => {
    expect(["0.10.0", "pkg@0.8.0", "v1.2", "1.0.0-rc.1"].map(isVersionRelease)).toEqual([true, true, true, true]);
    expect(["next", "2026-Q4", "1", ""].map(isVersionRelease)).toEqual([false, false, false, false]);
  });

  it("treats a prefixed name and its bare version as one release", () => {
    expect(sameRelease("@n-dx/core@0.10.0", "v0.10.0")).toBe(true);
    expect(sameRelease("0.10.0", "0.10.1")).toBe(false);
  });

  it("keeps two packages' releases apart, and lets a bare version match any package", () => {
    expect(releasePackage("@Acme/API@2.0.0")).toBe("@acme/api");
    expect(releasePackage("v2.0.0")).toBeUndefined();
    expect(sameRelease("@acme/api@2.0.0", "@acme/ui@2.0.0")).toBe(false);
    expect(sameRelease("@acme/api@2.0.0", "2.0.0")).toBe(true);
    expect(sameReleaseLine("@acme/api@2.0.0", "@acme/ui@1.0.0")).toBe(false);
    expect(sameReleaseLine("@acme/api@2.0.0", "@ACME/api@1.0.0")).toBe(true);
  });

  it("reads a two-part name as its .0 release, after that release's prereleases", () => {
    expect(compareReleases("0.10", "0.10.0")).toBe(0);
    expect(sameRelease("0.10", "@n-dx/core@v0.10.0")).toBe(true);
    expect(compareReleases("1.0", "1.0.0-rc.1")).toBeGreaterThan(0);
    expect(compareReleases("1.0", "1.0.1")).toBeLessThan(0);
  });

  it("orders semver by precedence, prereleases numerically and before their release", () => {
    const sorted = ["1.0.0", "1.0.0-beta.10", "0.10.0", "1.0.0-beta.2", "0.9.0", "pkg@0.8.0"].sort(compareReleases);
    expect(sorted).toEqual(["pkg@0.8.0", "0.9.0", "0.10.0", "1.0.0-beta.2", "1.0.0-beta.10", "1.0.0"]);
  });
});
