import { describe, expect, it } from "vitest";
import { mountOf } from "../src/base.js";
import type { AppNode, AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { storeOf } from "../src/source/store.js";
import { read } from "../src/ui/model.js";
import { ago, countText, machineLine, needs, whereOf } from "../src/ui/words.js";

const shopOf = async (state: AppState = fixture) => read(await storeOf(state), state);
/** The fixture with some fields of one record changed. */
const changed = (id: string, fields: Partial<AppNode>): AppState => ({
  ...fixture, nodes: fixture.nodes.map((n) => (n.id === id ? { ...n, ...fields } : n)),
});

describe("where the pages are mounted", () => {
  it.each([
    ["/", ""], ["/pending", ""], ["/app/", "/app"], ["/app/result/x", "/app"], ["/w/k/app/usage", "/w/k/app"],
    ["/p/one/app/", "/p/one/app"], ["/p/one/w/k/app/a/b", "/p/one/w/k/app"], ["/p/app/app/usage", "/p/app/app"], ["/application", ""],
  ])("%s is under %j", (path, mount) => expect(mountOf(path)).toBe(mount));
});

describe("what the pages read", () => {
  it("counts progress in finished steps and nothing else", async () => {
    const photos = (await shopOf()).inFlight[0]!;
    expect(photos.progress).toBeCloseTo(1 / 3);
    expect(whereOf(photos)).toBe("step 2 of 3 · reviewing");
  });

  it("pauses a build whose assistant can't work, and says so first", async () => {
    const shop = await shopOf(changed("claude", { state: "at its limit" }));
    expect(countText(shop)).toBe("1 paused");
    expect(needs(shop)[0]).toMatchObject({ title: "Claude reached its usage limit", body: "“Photos on a walk” is paused." });
  });

  it("leaves memory out when one program's can't be read", async () => {
    const whole = await shopOf(), part = await shopOf(changed("server", { memory: undefined }));
    expect(machineLine(whole)).toBe("3 programs · 0.9 GB");
    expect(machineLine(part)).toBe("3 programs");
  });

  it("does not call unread code healthy or an unread computer idle", async () => {
    const { healthLine } = await import("../src/ui/words.js");
    const shop = await shopOf({ ...fixture, nodes: [], edges: [], gaps: [{ about: "code", said: "x" }, { about: "computer", said: "x" }] });
    expect(healthLine(shop)).toBe("The code can't be read yet");
    expect(machineLine(shop)).toBe("This computer can't be read");
  });

  it("stops new builds at the project's own weekly limit", async () => {
    expect((await shopOf()).stopped).toBeUndefined();
    expect((await shopOf(changed("trailnotes", { atMost: 0.1 }))).stopped).toBe("limit");
  });
});

describe("how long ago", () => {
  it.each([
    ["2026-06-17", "today"], ["2026-06-16", "yesterday"], ["2026-06-14", "on Sunday"], ["2026-06-08", "last week"],
    ["2026-06-01", "2 weeks ago"], ["2026-05-02", "last month"], ["2026-02-02", "in February"], ["2025-02-02", "in February 2025"],
  ])("%s is %s", (day, said) => expect(ago(day, fixture.now)).toBe(said));
});
