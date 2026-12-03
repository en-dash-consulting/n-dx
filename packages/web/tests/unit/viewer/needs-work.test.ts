import { describe, it, expect, vi } from "vitest";
import { attentionZones, sharedNeedsWork, type NeedsWork } from "../../../src/viewer/views/needs-work.js";

const ANSWER: NeedsWork = {
  steps: [], items: [], enrichmentPass: 4, gated: [], findingZones: [],
  zones: { loose: { mark: "warn", needsWork: false, concerns: ["cohesion"] } },
};

describe("sharedNeedsWork", () => {
  it("asks once per loaded zones object and shares the answer", async () => {
    const key = {};
    const fetcher = vi.fn(async () => ANSWER);
    expect(await sharedNeedsWork(key, fetcher)).toBe(ANSWER);
    expect(await sharedNeedsWork(key, fetcher)).toBe(ANSWER);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("shares a pending request, but does not keep a failure: the next ask retries", async () => {
    const key = {};
    const fetcher = vi.fn<() => Promise<NeedsWork | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(ANSWER);
    const first = sharedNeedsWork(key, fetcher);
    expect(sharedNeedsWork(key, fetcher)).toBe(first);
    expect(await first).toBeNull();
    expect(await sharedNeedsWork(key, fetcher)).toBe(ANSWER);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe("attentionZones", () => {
  const zones = [{ id: "loose" }, { id: "healthy" }];

  it("is the zones the rule's metrics flag", () => {
    expect(attentionZones(zones, ANSWER)).toEqual([{ id: "loose" }]);
  });

  it("is unknown, not empty, without the rule's answer", () => {
    expect(attentionZones(zones, null)).toBeNull();
  });
});
