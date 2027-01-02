// @vitest-environment jsdom
import "./browser.js";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { ActReply, AppActName, AppNode, AppState, WayOn } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { drawOver, named, type Drawn } from "./draw.js";
import { fakeServer, type FakeServer } from "./fake/server.js";
import { write } from "./keyboard.js";
import { PLANLESS } from "./made-up.js";

/*
 * EVERY REFUSAL THE SERVER HAS FOR ASKING, in the words of packages/web/src/server/app/:
 * act-args.ts, routes-app-act.ts, read-request.ts and plan-acts.ts. Each is said where it
 * was pressed, its ways on are there as they came, and nothing that was typed is gone.
 */
const SAID = "Let me put a drawing on a walk", PENDING: WayOn = { label: "See pending work", open: "/pending" };
const refusal = (said: string, ...ways: WayOn[]): Extract<ActReply, { ok: false }> => ({ ok: false, said, ways });
const again = (act: AppActName, args: Record<string, unknown>): WayOn => ({ label: "Try again", act, args });
const asItIs: WayOn = { label: "Save it as it is", act: "save", args: { said: SAID } };

/** The ones any act can have, for the arguments that were sent. */
const anyAct = (act: AppActName, args: Record<string, unknown>) => [
  refusal("Something in what was sent could not be read, so nothing was changed.", PENDING),
  refusal("This project's server can't do that yet.", PENDING),
  { ...refusal("A build is using this project's plan right now.", again(act, args)), needs: "busy" as const },
  refusal("That did not work. Look at pending work before you try it again.", PENDING, again(act, args)),
  refusal(PLANLESS["no plan"], { label: "About this project", open: "/about" }),
  refusal(PLANLESS["not set up"], { label: "About this project", open: "/about" }),
  refusal(PLANLESS["older plan"], { label: "About this project", open: "/about" }),
  refusal("This project's plan could not be read.", again(act, args)),
];
const words = ["That is too long. Say it in fewer words.", "Say what you want to change first."].map((said) => refusal(said, PENDING));

const loose: AppNode = { id: "loose", kind: "request", label: "A loose one", said: "The map should be bigger", stage: "idea", order: 9 };
const state: AppState = { ...fixture, can: [...fixture.can, "build-sooner"], nodes: [...fixture.nodes, loose] };

let drawn: Drawn;
afterEach(async () => {
  await drawn.close();
  sessionStorage.clear();
});
const over = async (server: FakeServer, path: string) => (drawn = await drawOver(server, path));
const main = () => drawn.page.querySelector("main")!;
const heading = () => main().querySelector("h1")!.textContent;
const posts = () => drawn.server.asked.filter((a) => a.method === "POST").map((a) => ({ act: a.path.split("/").at(-1), args: a.body }));

/** Finds every way on and presses the acts, each from a page of its own, and holds what is sent to what came. */
async function waysWork(reply: Extract<ActReply, { ok: false }>, refuse: (reply: ActReply) => Promise<void>, still: () => void) {
  for (const way of reply.ways) {
    await refuse(reply);
    expect(main().textContent).toContain(reply.said);
    still();
    if ("open" in way) {
      expect([...main().querySelectorAll("a, button")].map(named), way.label).toContain(way.label);
    } else {
      drawn.server.replies = {};
      const button = [...main().querySelectorAll("button")].find((b) => named(b) === way.label)!;
      expect(button, way.label).toBeDefined();
      await act(async () => button.click());
      expect(posts().at(-1)).toEqual({ act: way.act, args: way.args });
    }
    await drawn.close();
    sessionStorage.clear();
  }
  await over(fakeServer(), "/");
}

describe("read is refused", () => {
  const typed = { said: SAID };
  const TRIED = "This could not be read just now. You can save what you typed as it is, and agree on the details later.";
  const NEVER = "Codex can't read requests on this computer yet. You can save what you typed as it is, and agree on the details later.";
  const all = [...anyAct("read", typed), ...words, refusal(TRIED, again("read", typed), asItIs), refusal(NEVER, asItIs, PENDING)];

  it.each(all.map((r) => [r.said, r] as const))("%s", async (_said, reply) => {
    await waysWork(reply, async (refused) => {
      const server = fakeServer(state);
      server.replies.read = refused;
      await over(server, `/ask?said=${encodeURIComponent(SAID)}`);
    }, () => expect(main().querySelector(".nx-said")!.textContent).toContain(SAID));
  });

  it("and saving it as it is leads where saving leads", async () => {
    const server = fakeServer(state);
    server.replies.read = refusal(NEVER, asItIs, PENDING);
    await over(server, `/ask?said=${encodeURIComponent(SAID)}`);
    await drawn.press("Save it as it is");
    expect(heading()).toBe("Pending work");
    expect(main().querySelector('[aria-label="Just saved"]')!.textContent).toContain(SAID);
  });
});

describe("save is refused", () => {
  const draft = { label: "A drawing", plain: "A walk can have one.", done: ["It shows"], plan: ["Add it"], part: "logbook" };
  /** What the page sends once a line was changed. */
  const args = { said: SAID, draft: { ...draft, done: ["It shows on the map"] } };
  const NEW = { label: "It's something new", act: "save" as const, args: { ...args, draft: { ...args.draft, fix: false } } };
  const FIX = { label: "It's a fix, sort it later", act: "save" as const, args: { ...args, draft: { ...args.draft, fix: true } } };
  const all = [
    ...anyAct("save", args), ...words,
    ...["That is too many lines at once. Split it into smaller requests.", "Say at least one way to know it is finished.",
      "One of the lines is empty. Fill it in or take it out.", "The answer is empty.", "Give the request a name.",
      "Say what will be different."].map((said) => refusal(said, PENDING)),
    refusal("Is this something new, or does it fix something that does not work?", NEW, FIX),
    refusal(
      "This app can't build a request yet, so nothing was saved. You can save it without building it.",
      { label: "Save without building", act: "save", args }, PENDING,
    ),
  ];
  const refuse = async (reply: ActReply, button = "Save for later") => {
    const server = fakeServer(state);
    server.replies = { read: { ok: true, reading: { of: "draft", draft } }, save: reply };
    await over(server, `/ask?said=${encodeURIComponent(SAID)}`);
    await write("Line 1", "It shows on the map");
    await drawn.press(button);
  };
  const line = () => main().querySelector<HTMLTextAreaElement>('[aria-label="Line 1"]')!.value;

  it.each(all.map((r) => [r.said, r] as const))("%s", (_said, reply) =>
    waysWork(reply, refuse, () => expect(line()).toBe("It shows on the map")));

  it("and saving without building goes to pending work, with nothing typed twice", async () => {
    await refuse(all.at(-1)!, "Build now");
    drawn.server.replies = {};
    await drawn.press("Save without building");
    expect(heading()).toBe("Pending work");
    expect(posts().at(-1)!.args).not.toHaveProperty("build");
  });

  it("by a server that never answered: it may be saved, so pending work comes first", async () => {
    await refuse({ ok: true });
    await drawn.close();
    const server = fakeServer(state);
    await over(server, `/ask?said=${encodeURIComponent(SAID)}`);
    server.down = true;
    await drawn.press("Save for later");
    const said = main().querySelector('[role="alert"]')!;
    expect(said.textContent).toContain("this may be saved already. Look at pending work before you try again.");
    expect([...said.querySelectorAll("a, button")].map((b) => b.textContent)).toEqual(["See pending work", "Try again"]);
    server.down = false;
  });
});

describe("agree is refused", () => {
  const NONE = "This request has no question waiting for an answer.";
  const CLOSED = "This request is already finished or was called off, so it can't be changed.";
  const own = [
    CLOSED, "This request is not in the plan anymore.", "The answer is empty.", "That is too long. Say it in fewer words.",
  ];
  const args = { id: "sharing", question: "Should a link stop working after a while?", answer: "After a month" };
  const since = [
    refusal("The question changed while you were answering, so nothing was saved.", { label: "See the question", open: "/ask/sharing" }),
    ...[NONE, "Somebody already said how to tell when this is finished, so nothing was changed."]
      .map((said) => refusal(said, { label: "See the request", open: "/requests/sharing" })),
  ].map((r) => ({ ...r, needs: "changed-since" as const }));
  const all = [...anyAct("agree", args), ...own.map((s) => refusal(s, PENDING)), ...since];

  it.each(all.map((r) => [r.said, r] as const))("%s", (_said, reply) =>
    waysWork(reply, async (refused) => {
      const server = fakeServer(state);
      server.replies.agree = refused;
      await over(server, "/ask/sharing");
      await write("Should a link stop working after a while?", "After a month");
      await drawn.press("Answer");
    }, () => expect(main().querySelector("textarea")!.value).toBe("After a month")));
});

describe("sort-into is refused", () => {
  const args = { id: "loose", part: "routes" }, sort = (answer: object) => ({ act: "sort-into" as const, args: { ...args, ...answer } });
  const OTHER: WayOn = { label: "Choose another part", open: "/ask/loose" };
  const LONG = "A private walk is never shown to anybody else, wherever it is listed and whoever asks for it, on every page there is";
  const all = [
    ...anyAct("sort-into", args),
    refusal("That part is not in this project anymore.", OTHER),
    ...["Somebody already put this in “Logbook”, so nothing was changed.",
      "Somebody already sorted this another way, so nothing was changed."].map((said) => ({ ...refusal(said, { label: "See the request", open: "/requests/loose" }), needs: "changed-since" as const })),
    ...["This request already says what it adds, so it is not a fix.",
      "This request already says exactly what it changes, so it can't be put in another part.",
      "This request is not in the plan anymore.",
      "This request is already finished or was called off, so it can't be changed."].map((said) => refusal(said, PENDING)),
    refusal(
      "Is this something new, or does it fix something that does not work?",
      { label: "It's something new", ...sort({ fix: false }) }, { label: "It's a fix", ...sort({ fix: true }) },
    ),
    refusal(
      "What does this fix? Choose what does not work as it should.",
      { label: "See a route on a map", ...sort({ fixes: "see-route" }) }, { label: LONG, ...sort({ fixes: "private-walks" }) },
      { label: "See all 9", ...sort({ all: true }) }, OTHER, { label: "It's something new", ...sort({ fix: false }) },
    ),
    refusal("There is nothing in that part yet that this could fix.", OTHER, { label: "It's something new", ...sort({ fix: false }) }),
  ];
  const refuse = (path: string, field: string, button: string) => async (reply: ActReply) => {
    const server = fakeServer(state);
    server.replies["sort-into"] = reply;
    await over(server, path);
    await write(field, "routes");
    await drawn.press(button);
  };
  const chosen = () => expect([...main().querySelectorAll("select")].some((s) => s.value === "routes")).toBe(true);

  it.each(all.map((r) => [r.said, r] as const))("on its page: %s", (_said, reply) =>
    waysWork(reply, refuse("/ask/loose", "The part it changes", "Put it there"), chosen));
  it.each(all.map((r) => [r.said, r] as const))("in pending work: %s", (_said, reply) =>
    waysWork(reply, refuse("/pending", "The part A loose one belongs to", "Put it there: A loose one"), chosen));

  it("and choosing another part goes back to the choice, on the page that has it", async () => {
    await refuse("/ask/loose", "The part it changes", "Put it there")(all.at(-1)!);
    const way = [...main().querySelectorAll("button")].find((b) => b.textContent === "Choose another part")!;
    way.focus();
    await drawn.press("Choose another part");
    expect(main().querySelector('[role="alert"]')).toBeNull();
    expect(document.activeElement!.tagName).toBe("SELECT");
  });
});

describe("a refusal that needs trust", () => {
  it("leads to the page that says what the project may do", async () => {
    const server = fakeServer(state), allow: WayOn = { label: "See what they allow", open: "/trust" };
    server.replies["build-now"] = { ...refusal("This project's settings let a build do more.", allow), needs: "trust" };
    await over(server, "/requests/search");
    await drawn.press("Build it");
    await drawn.follow("See what they allow");
    expect(heading()).toBe("What your project may do");
  });
});
