// @vitest-environment jsdom
import "./browser.js";
import { afterEach, describe, expect, it } from "vitest";
import type { ActReply, AppActs } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { changed, draw, type Drawn } from "./draw.js";
import { fakeServer } from "./fake/server.js";
import { pressKey, write } from "./keyboard.js";

/* An answer goes with the question it was given to, and is saved under no other one. */

const OLD = "Should a link stop working after a while?", NEW = "Who may open a link?";
const CHANGED = "The question changed while you were answering, so nothing was saved.";
const NONE = "This request has no question waiting for an answer.";

let drawn: Drawn | undefined;
afterEach(async () => {
  await drawn?.close();
  drawn = undefined;
  sessionStorage.clear();
});

describe("a question that changed while it was answered", () => {
  const main = () => drawn!.page.querySelector("main")!;
  const fields = () => [...main().querySelectorAll("form")]
    .map((f) => [f.querySelector("label")!.textContent, f.querySelector("textarea")!.value]);
  const agreed = () => drawn!.server.asked.filter((a) => a.path.endsWith("/act/agree")).map((a) => a.body);

  it("saves nothing, keeps what was typed under its own question and leads to the new one, which is empty", async () => {
    drawn = await draw(fixture, "/ask/sharing");
    await write(OLD, "After a month");
    // The page has not read this yet.
    drawn.server.change(changed("sharing", { question: NEW }));
    await pressKey("Answer");
    expect(agreed()).toEqual([{ id: "sharing", question: OLD, answer: "After a month" }]);
    expect(drawn.store.graph.getNode("sharing")).toMatchObject({ question: NEW });
    expect(drawn.store.graph.getNode("sharing")).not.toHaveProperty("answer");
    expect(main().querySelector('[role="alert"]')!.textContent).toBe(`${CHANGED}See the question`);
    // The record only shows which question is open now, not that anybody answered the old one.
    expect(main().textContent).toContain("Another question is open now. What you typed here may not be saved.");
    expect(main().textContent).not.toContain("This was answered");
    expect(fields()).toEqual([[NEW, ""], [OLD, "After a month"]]);
    await pressKey("See the question");
    expect(document.activeElement).toBe(main().querySelector("textarea"));
    expect(main().querySelector('[role="alert"]')).toBeNull();
    expect(fields()).toEqual([[NEW, ""], [OLD, "After a month"]]);
    await write(NEW, "Anybody");
    await pressKey("Answer");
    expect(agreed().at(-1)).toEqual({ id: "sharing", question: NEW, answer: "Anybody" });
    expect(fields()).toEqual([[OLD, "After a month"]]);
    // Still not that this one was answered: the answer that was saved is to the other.
    expect(main().textContent).toContain("This question isn't open anymore. What you typed here may not be saved.");
    expect(main().textContent).not.toContain("This was answered");
  });

  it("sends finish lines alone without a question", async () => {
    drawn = await draw(fixture, "/ask/sharing");
    await write("Line 1", "A link opens the route");
    await pressKey("Agree on this");
    expect(agreed()).toEqual([{ id: "sharing", done: ["A link opens the route"] }]);
  });
});

describe("the practice server", () => {
  const send = async (args: AppActs["agree"], state = fixture) => {
    const server = fakeServer(state), res = await server.fetch("/api/app/act/agree", { method: "POST", body: JSON.stringify(args) });
    const now = await (await server.fetch("/api/app/state")).json() as typeof fixture;
    return { status: res.status, reply: await res.json() as ActReply, r: now.nodes.find((n) => n.id === args.id)! };
  };

  it("refuses an answer to another question in the server's words, and saves the finish lines no more than the answer", async () => {
    const { status, reply, r } = await send({ id: "sharing", question: NEW, answer: "Anybody", done: ["It opens"] });
    expect(status).toBe(409);
    const ways = [{ label: "See the question", open: "/ask/sharing" }];
    expect(reply).toEqual({ ok: false, said: CHANGED, needs: "changed-since", ways });
    expect(r).toEqual(fixture.nodes.find((n) => n.id === "sharing"));
  });

  it("refuses an answer when no question is open", async () => {
    const { reply } = await send({ id: "search", question: OLD, answer: "After a month" });
    expect(reply).toEqual({ ok: false, said: NONE, needs: "changed-since", ways: [{ label: "See the request", open: "/requests/search" }] });
  });

  it.each<[string, AppActs["agree"]]>([
    ["an empty question", { id: "sharing", question: " ", answer: "After a month" }],
    ["a question without an answer", { id: "sharing", question: OLD, done: ["It opens"] }],
  ])("refuses %s", async (_what, args) => {
    const { reply, r } = await send(args);
    expect(reply.ok).toBe(false);
    expect(r).toMatchObject({ question: OLD });
  });

  it("takes the same question with other line breaks", async () => {
    expect((await send({ id: "sharing", question: OLD.replace(" after", "\n  after"), answer: "After a month" })).reply.ok).toBe(true);
  });
});
