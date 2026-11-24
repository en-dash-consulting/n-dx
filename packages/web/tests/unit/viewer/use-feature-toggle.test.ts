// @vitest-environment jsdom
/**
 * useFeatureToggle: the value before, at and after the first read of
 * GET /api/features. An on-by-default toggle must not show its surface
 * before the server has answered, or a project that stored `false` would see
 * it flash and send requests its routes refuse.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { useFeatureToggle } from "../../../src/viewer/hooks/use-feature-toggle.js";
import { servedDefault } from "../../../src/viewer/deployed-mode.js";

let root: HTMLElement;
let seen: boolean[];
let answer: () => Promise<Response>;

function Probe({ fallback }: { fallback: boolean }) {
  seen.push(useFeatureToggle("web.sidecar", fallback));
  return null;
}

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

async function mount(fallback: boolean): Promise<void> {
  await act(async () => { render(h(Probe, { fallback }), root); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

beforeEach(() => {
  root = document.createElement("div");
  seen = [];
  vi.stubGlobal("fetch", vi.fn(() => answer()));
});

afterEach(() => {
  render(null, root);
  vi.unstubAllGlobals();
  delete window.__NDX_DEPLOYED__;
});

describe("useFeatureToggle", () => {
  it("reads false until the server answers, then its answer", async () => {
    answer = () => json({ toggles: [{ key: "web.sidecar", enabled: true }] });
    await mount(true);
    expect(seen[0]).toBe(false);
    expect(seen.at(-1)).toBe(true);
  });

  it("never reads true for an on-by-default toggle stored false", async () => {
    answer = () => json({ toggles: [{ key: "web.sidecar", enabled: false }] });
    await mount(true);
    expect(seen).not.toContain(true);
  });

  it("falls back to the default when the answer does not list the key, or the read fails", async () => {
    answer = () => json({ features: {} });
    await mount(true);
    expect(seen.at(-1)).toBe(true);

    render(null, root);
    seen = [];
    answer = () => json({}, 500);
    await mount(true);
    expect(seen.at(-1)).toBe(true);
  });

  it("keeps its value when a later re-read fails", async () => {
    answer = () => json({ toggles: [{ key: "web.sidecar", enabled: false }] });
    await mount(true);
    answer = () => Promise.reject(new Error("offline"));
    await act(async () => {
      window.dispatchEvent(new Event("feature-toggle-changed"));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(seen.at(-1)).toBe(false);
  });

  it("servedDefault is on where a server answers and off in a static export", () => {
    expect(servedDefault()).toBe(true);
    window.__NDX_DEPLOYED__ = { basePath: "/", exportedAt: "2026-11-24T00:00:00.000Z" };
    expect(servedDefault()).toBe(false);
  });
});
