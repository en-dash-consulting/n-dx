import { describe, expect, it } from "vitest";

import {
  MAX_FEED_BYTES,
  UPDATE_FEED_ENV,
  allowedDownloadUrl,
  allowedFeedUrl,
  feedUrl,
  isNewerVersion,
  isReleaseSignedManifest,
  parseFeed,
  updateSource,
} from "../../src/shared/update-model.js";

const ZIP = "https://github.com/en-dash-consulting/n-dx/releases/download/desktop-v1.2.0/n-dx-Desktop-1.2.0-arm64.zip";

function feed(updateTo: Record<string, unknown>, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ currentRelease: "1.2.0", releases: [{ version: "1.2.0", updateTo: { version: "1.2.0", url: ZIP, ...updateTo } }], ...extra });
}

describe("feed address", () => {
  it("is the docs site's per-architecture file", () => {
    expect(feedUrl("arm64")).toBe("https://docs.n-dx.dev/desktop/darwin-arm64.json");
    expect(allowedFeedUrl(feedUrl("x64"))).toBe(true);
  });

  it("refuses anything off the allow-list", () => {
    for (const url of [
      "http://docs.n-dx.dev/desktop/darwin-arm64.json",
      "https://docs.n-dx.dev:8443/desktop/darwin-arm64.json",
      "https://evil.example/desktop/darwin-arm64.json",
      "https://docs.n-dx.dev.evil.example/desktop/darwin-arm64.json",
      "https://user@docs.n-dx.dev/desktop/darwin-arm64.json",
      "https://docs.n-dx.dev/desktop/darwin-arm64.json?u=me",
      "https://docs.n-dx.dev/desktop/darwin-arm64.json#x",
      "https://docs.n-dx.dev/other.json",
      "https://docs.n-dx.dev/desktop/darwin-arm64.json/../../x.json",
      "http://127.0.0.1:8000/feed.json",
      "file:///tmp/feed.json",
      "not a url",
      42,
    ]) {
      expect(allowedFeedUrl(url), String(url)).toBe(false);
    }
  });

  it("allows a loopback feed only for a test feed", () => {
    expect(allowedFeedUrl("http://127.0.0.1:8000/feed.json", { testFeed: true })).toBe(true);
    expect(allowedFeedUrl("http://localhost:8000/darwin-arm64.json", { testFeed: true })).toBe(true);
    expect(allowedFeedUrl("http://192.168.1.2:8000/feed.json", { testFeed: true })).toBe(false);
    expect(allowedFeedUrl("http://127.0.0.1:8000/feed.json?x=1", { testFeed: true })).toBe(false);
  });
});

describe("download address", () => {
  it("is a zip of this repository's desktop release for that version", () => {
    expect(allowedDownloadUrl(ZIP, "1.2.0")).toBe(true);
  });

  it("refuses other hosts, repositories, tags, schemes and files", () => {
    for (const url of [
      ZIP.replace("https:", "http:"),
      ZIP.replace("github.com", "github.com:444"),
      ZIP.replace("github.com", "evil.example"),
      ZIP.replace("en-dash-consulting/n-dx", "someone/n-dx"),
      ZIP.replace("desktop-v1.2.0", "desktop-v1.1.0"),
      ZIP.replace("desktop-v1.2.0", "@n-dx/core@1.2.0"),
      ZIP.replace(".zip", ".dmg"),
      `${ZIP}?token=1`,
      ZIP.replace("https://", "https://u:p@"),
      "https://github.com/en-dash-consulting/n-dx/releases/download/desktop-v1.2.0/sub/x.zip",
      "https://docs.n-dx.dev/desktop/n-dx-Desktop-1.2.0-arm64.zip",
    ]) {
      expect(allowedDownloadUrl(url, "1.2.0"), url).toBe(false);
    }
  });

  it("allows a loopback zip only for a test feed", () => {
    expect(allowedDownloadUrl("http://127.0.0.1:8000/app.zip", "1.2.0")).toBe(false);
    expect(allowedDownloadUrl("http://127.0.0.1:8000/app.zip", "1.2.0", { testFeed: true })).toBe(true);
    expect(allowedDownloadUrl("http://127.0.0.1:8000/app.dmg", "1.2.0", { testFeed: true })).toBe(false);
  });
});

describe("updateSource", () => {
  const packaged = { isPackaged: true, releaseSigned: true, arch: "arm64", env: {} };

  it("never checks from a source checkout", () => {
    expect(updateSource({ ...packaged, isPackaged: false })).toMatchObject({ kind: "unavailable", reason: expect.stringMatching(/source checkout/) });
    expect(updateSource({ ...packaged, isPackaged: false, releaseSigned: false, env: { [UPDATE_FEED_ENV]: "http://127.0.0.1:1/f.json" } }).kind).toBe("unavailable");
  });

  it("reads the docs site's feed for this architecture", () => {
    expect(updateSource(packaged)).toEqual({ kind: "feed", url: feedUrl("arm64"), testFeed: false, install: "squirrel", platform: "darwin" });
    expect(updateSource({ ...packaged, arch: "x64" })).toEqual({ kind: "feed", url: feedUrl("x64"), testFeed: false, install: "squirrel", platform: "darwin" });
    expect(updateSource({ ...packaged, arch: "ia32" }).kind).toBe("unavailable");
  });

  it("reads Windows' own feed and installs through the browser there", () => {
    expect(feedUrl("x64", "win32")).toBe("https://docs.n-dx.dev/desktop/win32-x64.json");
    expect(allowedFeedUrl(feedUrl("arm64", "win32"))).toBe(true);
    expect(allowedFeedUrl("https://docs.n-dx.dev/desktop/linux-x64.json")).toBe(false);
    expect(updateSource({ ...packaged, arch: "x64", platform: "win32" })).toEqual({ kind: "feed", url: feedUrl("x64", "win32"), testFeed: false, install: "browser", platform: "win32" });
    expect(updateSource({ ...packaged, platform: "darwin" })).toMatchObject({ install: "squirrel" });
    expect(updateSource({ ...packaged, arch: "x64", platform: "linux" })).toMatchObject({ kind: "unavailable", reason: expect.stringMatching(/no app updates for this system \(linux\)/) });
    const env = { [UPDATE_FEED_ENV]: "http://127.0.0.1:8000/win32-x64.json" };
    expect(updateSource({ ...packaged, releaseSigned: false, arch: "x64", platform: "win32", env })).toEqual({ kind: "feed", url: env[UPDATE_FEED_ENV], testFeed: true, install: "browser", platform: "win32" });
  });

  it("sends an unsigned Mac build to the browser, but keeps Squirrel for a signed one and for a test feed", () => {
    expect(updateSource({ ...packaged, releaseSigned: false })).toEqual({ kind: "feed", url: feedUrl("arm64"), testFeed: false, install: "browser", platform: "darwin" });
    expect(updateSource(packaged)).toMatchObject({ install: "squirrel" });
    const env = { [UPDATE_FEED_ENV]: "http://127.0.0.1:8000/darwin-arm64.json" };
    expect(updateSource({ ...packaged, releaseSigned: false, env })).toMatchObject({ install: "squirrel", testFeed: true });
  });

  it("takes a loopback test feed only in a build that is not release-signed", () => {
    const env = { [UPDATE_FEED_ENV]: "http://127.0.0.1:8000/darwin-arm64.json" };
    expect(updateSource({ ...packaged, env })).toEqual({ kind: "feed", url: feedUrl("arm64"), testFeed: false, install: "squirrel", platform: "darwin" });
    expect(updateSource({ ...packaged, releaseSigned: false, env })).toEqual({ kind: "feed", url: env[UPDATE_FEED_ENV], testFeed: true, install: "squirrel", platform: "darwin" });
    expect(updateSource({ ...packaged, releaseSigned: false, env: { [UPDATE_FEED_ENV]: "https://evil.example/f.json" } })).toMatchObject({ kind: "unavailable" });
  });
});

describe("isReleaseSignedManifest", () => {
  it("is true only for the exact marker package:mac writes", () => {
    expect(isReleaseSignedManifest({ name: "@n-dx/desktop", ndxDesktop: { releaseSigned: true } })).toBe(true);
    for (const manifest of [{}, null, "x", { ndxDesktop: true }, { ndxDesktop: { releaseSigned: "true" } }]) {
      expect(isReleaseSignedManifest(manifest)).toBe(false);
    }
  });
});

describe("isNewerVersion", () => {
  it("compares strict versions, a prerelease below its release", () => {
    expect(isNewerVersion("1.2.0", "1.1.9")).toBe(true);
    expect(isNewerVersion("1.2.0", "1.2.0")).toBe(false);
    expect(isNewerVersion("1.1.0", "1.2.0")).toBe(false);
    expect(isNewerVersion("1.2.0", "1.2.0-beta.1")).toBe(true);
    expect(isNewerVersion("1.2.0-beta.1", "1.2.0")).toBe(false);
  });

  it("never offers a version it cannot read", () => {
    expect(isNewerVersion("v2.0.0", "1.0.0")).toBe(false);
    expect(isNewerVersion("2.0.0 and more", "1.0.0")).toBe(false);
    expect(isNewerVersion("2.0.0", "dev")).toBe(false);
  });
});

describe("parseFeed", () => {
  it("returns the offer for currentRelease", () => {
    const result = parseFeed(feed({ name: "n-dx Desktop 1.2.0", notes: "Faster.\nSafer.", pub_date: "2026-12-15T10:00:00Z" }));
    expect(result).toEqual({
      ok: true,
      offer: { version: "1.2.0", name: "n-dx Desktop 1.2.0", notes: "Faster.\nSafer.", pubDate: "2026-12-15T10:00:00.000Z", url: ZIP },
    });
  });

  it("fills a missing name, notes and date", () => {
    expect(parseFeed(feed({}))).toMatchObject({ ok: true, offer: { name: "n-dx Desktop 1.2.0", notes: "", pubDate: null } });
    expect(parseFeed(feed({ pub_date: "yesterday" }))).toMatchObject({ ok: true, offer: { pubDate: null } });
  });

  it("keeps its text plain: control and direction characters removed, length capped", () => {
    const override = String.fromCharCode(0x202e);
    const separator = String.fromCharCode(0x2028);
    const result = parseFeed(feed({ name: `Evil${override}gnp.zip\nname`, notes: `a\u0007b${separator}\r\nc${"x".repeat(5000)}` }));
    if (!result.ok) throw new Error(result.problem);
    expect(result.offer.name).toBe("Evilgnp.zip name");
    expect(result.offer.notes.startsWith("ab\nc")).toBe(true);
    expect(result.offer.notes.length).toBe(4000);
  });

  it("refuses malformed feeds", () => {
    const cases: [string, RegExp][] = [
      ["not json", /not JSON/],
      ["[]", /not a JSON object/],
      [JSON.stringify({ currentRelease: "latest", releases: [] }), /currentRelease/],
      [JSON.stringify({ currentRelease: "1.2.0", releases: [] }), /releases/],
      [JSON.stringify({ currentRelease: "1.2.0", releases: "x" }), /releases/],
      [JSON.stringify({ currentRelease: "1.2.0", releases: [{ version: "1.1.0", updateTo: { version: "1.1.0", url: ZIP } }] }), /no release/],
      [JSON.stringify({ currentRelease: "1.2.0", releases: [{ version: "1.2.0", updateTo: { version: "1.3.0", url: ZIP } }] }), /updateTo/],
      [JSON.stringify({ currentRelease: "1.2.0", releases: [{ version: "1.2.0" }] }), /updateTo/],
      [feed({ url: "https://evil.example/n-dx-Desktop-1.2.0-arm64.zip" }), /not allowed/],
      [feed({ url: 7 }), /not allowed/],
      [" ".repeat(MAX_FEED_BYTES + 1), /too large/],
    ];
    for (const [text, problem] of cases) {
      const result = parseFeed(text);
      expect(result.ok, text.slice(0, 80)).toBe(false);
      if (!result.ok) expect(result.problem).toMatch(problem);
    }
  });

  it("accepts a loopback download only from a test feed", () => {
    const local = feed({ url: "http://127.0.0.1:8000/n-dx-Desktop-1.2.0-arm64.zip" });
    expect(parseFeed(local).ok).toBe(false);
    expect(parseFeed(local, { testFeed: true }).ok).toBe(true);
  });
});
