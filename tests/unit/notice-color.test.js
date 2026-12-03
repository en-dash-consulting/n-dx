import { afterEach, describe, expect, it, vi } from "vitest";
import { formatStalenessNotice } from "../../packages/core/stale-check.js";
import { formatUpdateNotice } from "../../packages/core/update-check.js";
import { resetColorCache } from "../../packages/core/cli-brand.js";

afterEach(() => { vi.unstubAllEnvs(); resetColorCache(); });

describe("stderr notice colors", () => {
  it.each([
    { tty: true, noColor: "1", colored: false },
    { tty: false, noColor: undefined, colored: false },
    { tty: true, noColor: undefined, colored: true },
  ])("respects stderr TTY=$tty and NO_COLOR=$noColor", ({ tty, noColor, colored }) => {
    vi.stubEnv("NO_COLOR", noColor);
    vi.stubEnv("FORCE_COLOR", undefined);
    const descriptors = [process.stdout, process.stderr].map((stream) => Object.getOwnPropertyDescriptor(stream, "isTTY"));
    Object.defineProperty(process.stdout, "isTTY", { configurable: true, value: true });
    Object.defineProperty(process.stderr, "isTTY", { configurable: true, value: tty });
    resetColorCache();
    try {
      const notices = [formatStalenessNotice([{ kind: "missing-dir", dir: ".hench" }]), formatUpdateNotice({ current: "1.0.0", latest: "1.0.1", manager: "npm" })];
      for (const notice of notices) expect(notice.includes("\x1b[")).toBe(colored);
      expect(notices[0]).toContain("ndx init");
      expect(notices[1]).toContain("npm i -g @n-dx/core@latest");
    } finally {
      [process.stdout, process.stderr].forEach((stream, i) => {
        if (descriptors[i]) Object.defineProperty(stream, "isTTY", descriptors[i]);
        else delete stream.isTTY;
      });
    }
  });
});
