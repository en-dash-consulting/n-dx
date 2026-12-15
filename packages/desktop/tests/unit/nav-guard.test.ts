import { describe, expect, it } from "vitest";

import { classifyNavigation } from "../../src/shared/nav-guard.js";

const HUB = "http://127.0.0.1:3117";

describe("classifyNavigation", () => {
  it("allows the hub's own origin", () => {
    expect(classifyNavigation(`${HUB}/p/app/work`, HUB)).toBe("allow");
    expect(classifyNavigation(`${HUB}/x/ext/~key/`, HUB)).toBe("allow");
  });

  it("sends other http(s) origins to the system browser", () => {
    expect(classifyNavigation("https://github.com/en-dash-consulting/n-dx", HUB)).toBe("external");
    // Same host, other port: another server, not this hub.
    expect(classifyNavigation("http://127.0.0.1:4000/", HUB)).toBe("external");
    expect(classifyNavigation("http://localhost:3117/p/app/", HUB)).toBe("external");
    expect(classifyNavigation("https://127.0.0.1:3117/", HUB)).toBe("external");
  });

  it("denies every other scheme", () => {
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi", "vscode://open", "mailto:a@b.c", "ftp://host/"]) {
      expect(classifyNavigation(url, HUB)).toBe("deny");
    }
  });

  it("denies user info, which can disguise the real host", () => {
    expect(classifyNavigation("http://127.0.0.1:3117@evil.example/", HUB)).toBe("deny");
    expect(classifyNavigation(`http://user:pw@127.0.0.1:3117/`, HUB)).toBe("deny");
  });

  it("denies garbage, and allows nothing while there is no hub origin", () => {
    expect(classifyNavigation("::::", HUB)).toBe("deny");
    expect(classifyNavigation(`${HUB}/p/app/`, "")).toBe("external");
  });
});
