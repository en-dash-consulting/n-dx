import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { buildFeed, downloadUrl, feedFileName, parseFeedArgs, RELEASE_REPO, writeFeeds } from "../../scripts/update-feed.mjs";
import { RELEASE_REPO as APP_RELEASE_REPO, feedUrl, parseFeed } from "../../src/shared/update-model.js";

const env = { defaultOut: "/repo/docs/public/desktop", now: new Date("2026-12-15T12:00:00Z") };
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("parseFeedArgs", () => {
  it("derives every artifact name, Mac and Windows, from the version", () => {
    expect(parseFeedArgs(["--version=1.2.0"], env)).toEqual({
      version: "1.2.0",
      notes: "",
      pubDate: "2026-12-15T12:00:00.000Z",
      out: env.defaultOut,
      artifacts: {
        arm64: "n-dx-Desktop-1.2.0-arm64.zip",
        x64: "n-dx-Desktop-1.2.0-x64.zip",
        "win32-x64": "n-dx-Desktop-1.2.0-win32-x64.zip",
        "win32-arm64": "n-dx-Desktop-1.2.0-win32-arm64.zip",
      },
    });
  });

  it("writes only the systems named, so a release without a Windows build offers Windows nothing", () => {
    expect(Object.keys(parseFeedArgs(["--version=1.2.0", "--platforms=darwin"], env).artifacts)).toEqual(["arm64", "x64"]);
    expect(Object.keys(parseFeedArgs(["--version=1.2.0", "--platforms=win32"], env).artifacts)).toEqual(["win32-x64", "win32-arm64"]);
    expect(parseFeedArgs(["--version=1.2.0", "--win32-x64=w-1.2.0.zip"], env).artifacts["win32-x64"]).toBe("w-1.2.0.zip");
    expect(() => parseFeedArgs(["--version=1.2.0", "--platforms=linux"], env)).toThrow(/--platforms/);
    expect(() => parseFeedArgs(["--version=1.2.0", "--platforms="], env)).toThrow(/--platforms/);
  });

  it("takes notes, a date, artifact names and an output directory", () => {
    expect(
      parseFeedArgs(["--version=1.2.0", "--notes=Faster", "--date=2026-12-14T09:00:00Z", "--arm64=app-1.2.0-a.zip", "--x64=app-1.2.0-x.zip", "--out=/tmp/f"], env),
    ).toMatchObject({ notes: "Faster", pubDate: "2026-12-14T09:00:00.000Z", out: "/tmp/f", artifacts: { arm64: "app-1.2.0-a.zip", x64: "app-1.2.0-x.zip" } });
  });

  it("refuses a bad version, date, artifact or option", () => {
    expect(() => parseFeedArgs([], env)).toThrow(/--version/);
    expect(() => parseFeedArgs(["--version=v1.2"], env)).toThrow(/--version/);
    expect(() => parseFeedArgs(["--version=1.2.0", "--date=soon"], env)).toThrow(/--date/);
    expect(() => parseFeedArgs(["--version=1.2.0", "--arm64=app.dmg"], env)).toThrow(/--arm64/);
    expect(() => parseFeedArgs(["--version=1.2.0", "--x64=../x-1.2.0.zip"], env)).toThrow(/--x64/);
    expect(() => parseFeedArgs(["--version=1.2.0", "--x64=app-1.1.0.zip"], env)).toThrow(/does not name version/);
    expect(() => parseFeedArgs(["--version=1.2.0", "--out="], env)).toThrow(/--out/);
    expect(() => parseFeedArgs(["--version=1.2.0", "--channel=beta"], env)).toThrow(/Unknown option/);
  });
});

describe("the feed", () => {
  it("names the release the workflow publishes, in the repository the app allows", () => {
    expect(RELEASE_REPO).toBe(APP_RELEASE_REPO);
    expect(downloadUrl("1.2.0", "n-dx-Desktop-1.2.0-x64.zip")).toBe(
      "https://github.com/en-dash-consulting/n-dx/releases/download/desktop-v1.2.0/n-dx-Desktop-1.2.0-x64.zip",
    );
  });

  it("is Squirrel.Mac's static format, and the app accepts it", () => {
    const written = buildFeed({ version: "1.2.0", artifact: "n-dx-Desktop-1.2.0-arm64.zip", notes: "Faster", pubDate: "2026-12-15T12:00:00.000Z" });
    expect(written).toEqual({
      currentRelease: "1.2.0",
      releases: [
        {
          version: "1.2.0",
          updateTo: {
            version: "1.2.0",
            name: "n-dx Desktop 1.2.0",
            notes: "Faster",
            pub_date: "2026-12-15T12:00:00.000Z",
            url: downloadUrl("1.2.0", "n-dx-Desktop-1.2.0-arm64.zip"),
          },
        },
      ],
    });
    expect(parseFeed(JSON.stringify(written))).toMatchObject({ ok: true, offer: { version: "1.2.0", notes: "Faster" } });
  });

  it("writes one file per system and architecture, at the paths the app reads", () => {
    const out = mkdtempSync(join(tmpdir(), "ndx-feed-"));
    dirs.push(out);
    const files = writeFeeds({ ...parseFeedArgs(["--version=1.2.0"], env), out });
    const all = ["darwin-arm64.json", "darwin-x64.json", "win32-arm64.json", "win32-x64.json"];
    expect(readdirSync(out).sort()).toEqual(all);
    expect(files.map((f) => f.slice(out.length + 1)).sort()).toEqual(all);
    for (const arch of ["arm64", "x64"] as const) {
      expect(feedUrl(arch, "win32").endsWith(`/desktop/${feedFileName(`win32-${arch}`)}`)).toBe(true);
      const parsed = parseFeed(readFileSync(join(out, feedFileName(`win32-${arch}`)), "utf-8"));
      expect(parsed).toMatchObject({ ok: true, offer: { url: downloadUrl("1.2.0", `n-dx-Desktop-1.2.0-win32-${arch}.zip`) } });
    }
    for (const arch of ["arm64", "x64"] as const) {
      expect(feedUrl(arch).endsWith(`/desktop/${feedFileName(arch)}`)).toBe(true);
      const parsed = parseFeed(readFileSync(join(out, feedFileName(arch)), "utf-8"));
      expect(parsed).toMatchObject({ ok: true, offer: { url: downloadUrl("1.2.0", `n-dx-Desktop-1.2.0-${arch}.zip`) } });
    }
  });
});
