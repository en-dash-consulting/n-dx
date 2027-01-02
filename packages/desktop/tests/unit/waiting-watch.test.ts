import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { HubResponse } from "../../src/main/hub-client.js";
import { HIDDEN_POLL_MS } from "../../src/main/monitor.js";
import { WaitingWatch, type WaitingSource } from "../../src/main/waiting-watch.js";
import type { Selection } from "../../src/shared/addresses.js";
import type { HubProject } from "../../src/shared/sidebar-model.js";

const project = (id: string, state = "healthy"): HubProject => ({ id, name: id, repoRoot: `/${id}`, worktrees: [], state });
const request = (stage: string) => ({ id: "a", kind: "request", label: "A", stage });
const ai = (state: string) => ({ id: "claude", kind: "assistant", label: "Claude", state });
const OK = (...nodes: object[]): HubResponse => ({ status: 200, etag: '"1"', body: { contract: 1, now: "", nodes, edges: [], gaps: [] } });
const DOWN: HubResponse = { status: 0, body: null };

class FakeHub implements WaitingSource {
  asked: { at: string; etag: string | null }[] = [];
  answers = new Map<string, HubResponse | Promise<HubResponse>>();
  async appState(at: Selection, etag: string | null): Promise<HubResponse> {
    const key = [at.projectId, at.worktreeKey].filter(Boolean).join("/");
    this.asked.push({ at: key, etag });
    return this.answers.get(key) ?? DOWN;
  }
}

function setup() {
  const raised: string[] = [], counts: number[] = [];
  const watch = new WaitingWatch({
    onNotice: (at, n) => raised.push([at.projectId, at.worktreeKey, n.kind, n.about].filter(Boolean).join(" ")),
    onCount: (n) => counts.push(n),
  });
  const hub = new FakeHub();
  /** The next round, at the pace the app reads. */
  const next = () => vi.advanceTimersByTimeAsync(HIDDEN_POLL_MS);
  const settle = () => vi.advanceTimersByTimeAsync(0);
  return { watch, hub, raised, counts, next, settle };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("WaitingWatch", () => {
  it("counts what already waits without a word, and raises what comes up after", async () => {
    const { watch, hub, raised, counts, next, settle } = setup();
    hub.answers.set("shop", OK(request("building"), ai("signed out")));
    watch.follow(hub, [project("shop")], null);
    await settle();
    expect([raised, counts]).toEqual([[], [1]]);
    hub.answers.set("shop", OK(request("trying"), ai("signed out")));
    await next();
    await next();
    expect([raised, counts]).toEqual([["shop ready a"], [1, 2]]);
    hub.answers.set("shop", OK(request("kept"), ai("connected")));
    await next();
    expect(counts).toEqual([1, 2, 0]);
  });

  it("asks with the last answer's tag, and takes a 304 as nothing changed", async () => {
    const { watch, hub, raised, counts, next, settle } = setup();
    hub.answers.set("shop", OK(request("trying")));
    watch.follow(hub, [project("shop")], null);
    await settle();
    hub.answers.set("shop", { status: 304, body: null });
    await next();
    await next();
    expect(hub.asked.map((a) => a.etag)).toEqual([null, '"1"', '"1"']);
    expect([raised, counts]).toEqual([[], [1]]);
  });

  it("asks only healthy projects, and leaves one without the new pages alone until its server was away", async () => {
    const { watch, hub, next, settle } = setup();
    hub.answers.set("old", { status: 404, body: null });
    watch.follow(hub, [project("old"), project("off", "stopped"), project("new", "starting")], null);
    await settle();
    await next();
    await next();
    expect(hub.asked.map((a) => a.at)).toEqual(["old"]);
    watch.follow(hub, [project("old", "starting")], null);
    watch.follow(hub, [project("old")], null);
    await next();
    expect(hub.asked).toHaveLength(2);
  });

  it("asks less often while a project fails, keeps what was known, and tells what happened meanwhile", async () => {
    const { watch, hub, raised, counts, next, settle } = setup();
    hub.answers.set("shop", OK(request("building"), { ...request("trying"), id: "b" }));
    watch.follow(hub, [project("shop")], null);
    await settle();
    hub.answers.set("shop", DOWN);
    for (let i = 0; i < 10; i++) await next();
    // Ten rounds, and from the third failure on the wait is longer than a round.
    expect(hub.asked.length).toBeLessThan(8);
    expect(counts).toEqual([1]);
    hub.answers.set("shop", OK(request("trying"), { ...request("trying"), id: "b" }));
    for (let i = 0; i < 5; i++) await next();
    expect([raised, counts]).toEqual([["shop ready a"], [1, 2]]);
  });

  it("follows the copy the window shows, and starts anew when it shows another", async () => {
    const { watch, hub, raised, counts, settle } = setup();
    hub.answers.set("shop", OK(request("building")));
    hub.answers.set("shop/k", OK(request("trying")));
    hub.answers.set("other", OK());
    const projects = [project("shop"), project("other")];
    watch.follow(hub, projects, { projectId: "shop", worktreeKey: null });
    await settle();
    watch.follow(hub, projects, { projectId: "shop", worktreeKey: "k" });
    await settle();
    expect(hub.asked.map((a) => a.at)).toEqual(["shop", "other", "shop/k", "other"]);
    expect(hub.asked[2]!.etag).toBeNull();
    expect([raised, counts]).toEqual([[], [1]]);
  });

  it("says once that an AI was signed out, however many projects say so", async () => {
    const { watch, hub, raised, counts, next, settle } = setup();
    for (const id of ["one", "two"]) hub.answers.set(id, OK(ai("connected")));
    watch.follow(hub, [project("one"), project("two")], null);
    await settle();
    for (const id of ["one", "two"]) hub.answers.set(id, OK(ai("signed out")));
    await next();
    expect(raised).toEqual(["one signed-out claude"]);
    // The number is the pages' own, over all projects.
    expect(counts.at(-1)).toBe(2);
  });

  it("says the same sign-out once when the project that said it stops answering, and a later one again", async () => {
    const { watch, hub, raised, next, settle } = setup();
    for (const id of ["one", "two"]) hub.answers.set(id, OK(ai("connected")));
    watch.follow(hub, [project("one"), project("two")], null);
    await settle();
    hub.answers.set("one", OK(ai("signed out")));
    await next();
    hub.answers.set("one", DOWN);
    await next();
    hub.answers.set("two", OK(ai("signed out")));
    await next();
    expect(raised).toEqual(["one signed-out claude"]);
    // Signed in again, which only the project that is still read can tell. Then it is signed out once more.
    hub.answers.set("two", OK(ai("connected")));
    await next();
    hub.answers.set("two", OK(ai("signed out")));
    await next();
    expect(raised).toEqual(["one signed-out claude", "two signed-out claude"]);
  });

  it("does not let a project that stopped long ago keep another from saying that an AI was signed out", async () => {
    const { watch, hub, raised, next, settle } = setup();
    for (const id of ["one", "two"]) hub.answers.set(id, OK(ai("connected")));
    watch.follow(hub, [project("one"), project("two")], null);
    await settle();
    hub.answers.set("one", OK(ai("signed out")));
    await next();
    watch.follow(hub, [project("one", "stopped"), project("two")], null);
    await vi.advanceTimersByTimeAsync(61 * 60_000);
    hub.answers.set("two", OK(ai("signed out")));
    await next();
    expect(raised).toEqual(["one signed-out claude", "two signed-out claude"]);
  });

  it("says a sign-out though another project was signed out when the app first looked", async () => {
    const { watch, hub, raised, next, settle } = setup();
    hub.answers.set("one", OK(ai("signed out")));
    hub.answers.set("two", OK(ai("connected")));
    watch.follow(hub, [project("one"), project("two")], null);
    await settle();
    hub.answers.set("two", OK(ai("signed out")));
    await next();
    expect(raised).toEqual(["two signed-out claude"]);
  });

  it("lets a sign-out that another project goes on telling of count for an hour, and no longer", async () => {
    const { watch, hub, raised, next, settle } = setup();
    const ids = ["one", "two", "three"];
    for (const id of ids) hub.answers.set(id, OK(ai("connected")));
    watch.follow(hub, ids.map((id) => project(id)), null);
    await settle();
    hub.answers.set("one", OK(ai("signed out")));
    await next();
    await vi.advanceTimersByTimeAsync(58 * 60_000);
    hub.answers.set("two", OK(ai("signed out")));
    await next();
    expect(raised).toEqual(["one signed-out claude"]);
    await vi.advanceTimersByTimeAsync(61 * 60_000);
    hub.answers.set("three", OK(ai("signed out")));
    await next();
    expect(raised).toEqual(["one signed-out claude", "three signed-out claude"]);
  });

  it("reads a copy that is opened during a round right after it, not a round later", async () => {
    const { watch, hub, counts, settle } = setup();
    let send = (_: HubResponse) => {};
    hub.answers.set("shop", new Promise<HubResponse>((resolve) => (send = resolve)));
    hub.answers.set("shop/k", OK(request("trying")));
    watch.follow(hub, [project("shop")], null);
    watch.follow(hub, [project("shop")], { projectId: "shop", worktreeKey: "k" });
    send(OK());
    await settle();
    expect(hub.asked.map((a) => a.at)).toEqual(["shop", "shop/k"]);
    expect(counts).toEqual([1]);
  });

  it("clears the number and forgets everything when the look goes off, and then starts anew", async () => {
    const { watch, hub, raised, counts, next, settle } = setup();
    hub.answers.set("shop", OK(request("building"), { ...request("trying"), id: "b" }));
    watch.follow(hub, [project("shop")], null);
    await settle();
    watch.stop();
    expect(counts).toEqual([1, 0]);
    hub.answers.set("shop", OK(request("trying")));
    await next();
    expect(hub.asked).toHaveLength(1);
    watch.follow(hub, [project("shop")], null);
    await settle();
    expect([raised, counts]).toEqual([[], [1, 0, 1]]);
  });

  it("drops an answer that comes after the look went off", async () => {
    const { watch, hub, counts, settle } = setup();
    let send = (_: HubResponse) => {};
    hub.answers.set("shop", new Promise<HubResponse>((resolve) => (send = resolve)));
    watch.follow(hub, [project("shop")], null);
    watch.stop();
    send(OK(request("trying")));
    await settle();
    expect(counts).toEqual([]);
  });

  it("keeps what it knew while the hub is away, and drops a project that is no longer registered", async () => {
    const { watch, hub, counts, settle } = setup();
    hub.answers.set("shop", OK(request("trying")));
    watch.follow(hub, [project("shop")], null);
    await settle();
    watch.follow(null, [project("shop")], null);
    expect(counts).toEqual([1]);
    watch.follow(hub, [], null);
    expect(counts).toEqual([1, 0]);
  });

  it("asks once at a time, however often it is told to follow", async () => {
    const { watch, hub, settle } = setup();
    hub.answers.set("shop", OK());
    for (let i = 0; i < 5; i++) watch.follow(hub, [project("shop")], null);
    await settle();
    expect(hub.asked).toHaveLength(1);
  });
});

it("leaves the system's notifications and the Dock's number to one module", () => {
  const src = join(import.meta.dirname, "..", "..", "src");
  const files = readdirSync(src, { recursive: true, encoding: "utf-8" }).filter((f) => /\.c?ts$/.test(f));
  const users = files.filter((f) => /new Notification\(|setBadgeCount\(/.test(readFileSync(join(src, f), "utf-8")));
  expect(users.map((f) => f.split(sep).join("/"))).toEqual(["main/notifier.ts"]);
});
