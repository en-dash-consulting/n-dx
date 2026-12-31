// @vitest-environment jsdom
import "./browser.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppActs } from "../src/contract.js";
import { drawOver, type Drawn } from "./draw.js";
import { GRANTED } from "./fake/asking.js";
import { fakeServer, type FakeServer } from "./fake/server.js";
import { write } from "./keyboard.js";

/* WHAT WAS ASKED AND ANSWERED ON THE WAY: how it is shown, how it is sent, and what comes along from one wording to the next. */
const VAGUE = "Something nicer", WHO = "Who is it for?", OWN = "Or say it in your own words", DRAWING = "Let me put a drawing on a walk";

let drawn: Drawn;
afterEach(async () => {
  vi.restoreAllMocks();
  await drawn.close();
  sessionStorage.clear();
});
const main = () => drawn.page.querySelector("main")!;
const heading = () => main().querySelector("h1")!.textContent;
const text = () => main().textContent!;
const sent = <Name extends "read" | "save">(name: Name) =>
  drawn.server.asked.filter((a) => a.path.endsWith(`/act/${name}`)).map((a) => a.body as AppActs[Name]);
async function at(path: string, server: FakeServer = drawn.server) {
  if (drawn?.page.isConnected) await drawn.close();
  drawn = await drawOver(server, path);
}
const asked = (said: string, ...answers: [string, string][]) =>
  `/ask?${new URLSearchParams([["said", said], ...answers.flatMap(([q, a]) => [["question", q], ["picked", a]])])}`;
/** What /ask lists as not saved. */
async function listed(): Promise<string> {
  await at("/ask");
  return main().querySelector(".nx-unsaved")?.textContent ?? "";
}

describe("more than one answer", () => {
  const TWO: [string, string][] = [[WHO, "Members"], ["How big?", "Small"]];

  it("is shown under its own question, and sent with the earlier ones before it", async () => {
    await at(asked(DRAWING, ...TWO), fakeServer());
    expect([...main().querySelectorAll(".nx-said > div")].map((d) => d.textContent)).toEqual([`${WHO}Members`, "How big?Small"]);
    const args = { said: DRAWING, before: [{ question: WHO, answer: "Members" }], question: "How big?", answer: "Small" };
    expect(sent("read")).toEqual([args]);
    await drawn.press("Save for later");
    expect(sent("save")[0]).toMatchObject(args);
    expect(await listed()).toBe("");
  });

  it("goes with words that are saved as they are, where nothing is read", async () => {
    const server = fakeServer();
    server.replies.read = { ok: false, said: "This could not be read just now.", ways: [] };
    server.change({ can: ["save"] });
    await at(asked(DRAWING, ...TWO), server);
    await drawn.press("Save it as it is");
    expect(sent("save")).toEqual([
      { said: DRAWING, before: [{ question: WHO, answer: "Members" }], question: "How big?", answer: "Small" },
    ]);
  });

  it("goes with the way on of a refusal, and nothing of it is listed as not saved afterwards", async () => {
    const server = fakeServer();
    const args = { said: DRAWING, before: [{ question: WHO, answer: "Members" }], question: "How big?", answer: "Small" };
    server.replies.read = {
      ok: false, said: "This could not be read just now. You can save what you typed as it is, and agree on the details later.",
      ways: [{ label: "Try again", act: "read", args }, { label: "Save it as it is", act: "save", args }],
    };
    // Typed and not picked, so there is something of theirs to lose.
    await at(asked(DRAWING, ...TWO).replaceAll("picked=", "answer="), server);
    await drawn.press("Save it as it is");
    expect(sent("save")).toEqual([args]);
    expect(await listed()).toBe("");
  });

  it("ends in a draft after two, which says what was taken for granted and takes that along unchanged", async () => {
    await at(asked(VAGUE), fakeServer());
    await write(OWN, "I'm not sure");
    await drawn.press("Answer");
    expect(heading()).toBe("Which people should notice it first?");
    await write(OWN, "Still not sure");
    await drawn.press("Answer");
    expect(heading()).toBe("Is this right?");
    expect(main().querySelector(".nx-granted")!.textContent).toBe(`Taken for granted: ${GRANTED}`);
    await write("Line 1", "Visitors see it");
    await drawn.press("Save for later");
    expect(sent("save")[0]!.draft).toMatchObject({ assumed: GRANTED, done: ["Visitors see it", "It looks right on a phone"] });
    expect(await listed()).toBe("");
  });

  it("goes with a second question that is left for later, and nothing of it is listed as not saved afterwards", async () => {
    await at(asked(VAGUE), fakeServer());
    await write(OWN, "I'm not sure");
    await drawn.press("Answer");
    await drawn.press("Save it as it is");
    const before = [{ question: WHO, answer: "I'm not sure" }];
    expect(sent("save")).toEqual([{ said: VAGUE, before, question: "Which people should notice it first?" }]);
    expect(await listed()).toBe("");
  });

  it("says nothing of what was taken for granted when nothing was", async () => {
    await at(asked(DRAWING), fakeServer());
    expect(text()).not.toContain("Taken for granted");
  });
});

describe("the two sentences the AI is told about", () => {
  it.each([
    ["Can I print a walk?", "It's something to build", "Is this something to build?", "Yes, it's something to build."],
    ["Weather on the day", "It's something else", "Is this the same as “Weather on the day”?", "No, it's something else."],
  ])("go as they are, with their question: %s", async (said, press, question, answer) => {
    await at(asked(said), fakeServer());
    await drawn.press(press);
    expect(sent("read").at(-1)).toEqual({ said, question, answer });
  });
});

describe("a part that was chosen", () => {
  it("is the newest one, however often somebody goes between two wordings", async () => {
    const reword = async (words: string) => {
      await drawn.press("Change it");
      await write("Say it another way", words);
      await drawn.press("Read it again");
    };
    const part = () => main().querySelector("select")!.value, one = DRAWING, other = "Let me put a map on a walk";
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => (now += 1));
    await at(asked(one), fakeServer());
    await write("The part it changes", "routes");
    await reword(other);
    expect(part()).toBe("routes");
    await write("The part it changes", "");
    await reword(one);
    expect(part()).toBe("");
    await write("The part it changes", "routes");
    await reword(other);
    expect(part()).toBe("routes");
  });
});
