import type { AppActs } from "../contract.js";
import type { Tab } from "./kept.js";

/*
 * THE WORDS SOMEBODY TYPED, ON THEIR WAY TO BEING A REQUEST, with what they
 * answered on the way. Both are in the address when they are short, so Back and
 * a reload have them, and kept for the tab when they are not. What came of
 * reading them, and what was typed since, is in unsaved.ts.
 */
export interface Answered {
  question: string;
  answer: string;
  /** Pressed and not typed, so there is nothing of theirs in it to lose. */
  picked?: true;
  /** Typed beside the pick right before it, so the two are one answer to one question. */
  beside?: true;
}
export interface Typed {
  said: string;
  /** The oldest first. */
  answers: Answered[];
}

/** The answers under the question each is for. The same question can be asked twice, and then it is there twice. */
export function byQuestion(answers: Answered[]): { question: string; answers: string[] }[] {
  const rounds: { question: string; answers: string[] }[] = [];
  for (const { question, answer, beside } of answers) {
    const last = rounds.at(-1);
    if (beside && last) last.answers.push(answer);
    else rounds.push({ question, answers: [answer] });
  }
  return rounds;
}

const roundsOf = ({ answers }: Typed) =>
  byQuestion(answers).map((round) => ({ ...(round.question ? { question: round.question } : {}), answer: round.answers.join("\n") }));

/** How it is sent: the newest question with its answer, and the ones before it. After two the server asks nothing more. */
export function sentAs(typed: Typed): AppActs["read"] {
  const { said } = typed, before = roundsOf(typed), last = before.pop();
  return last ? { said, ...(before.length ? { before } : {}), ...last } : { said };
}

/** How it is saved with a question that is left for later. It goes without an answer, and the request asks it again. */
export function leftOpen(typed: Typed, question: string): AppActs["save"] {
  const before = roundsOf(typed);
  return { said: typed.said, ...(before.length ? { before } : {}), question };
}

/** The answers in what was sent, however they were divided. */
export const answersIn = ({ before = [], question, answer }: AppActs["read"]) =>
  [...before, ...(answer ? [{ question, answer }] : [])].map((round) => [round.question ?? "", round.answer]);

/** What everything about these words and answers is kept under. */
export const ASKED = "asked:";
export const keyOf = ({ said, answers }: Typed) =>
  `${ASKED}${JSON.stringify([said, ...answers.flatMap(({ question, answer, beside }) => [beside ? null : question, answer])])}`;

/** Longer addresses than this are not made where the words can be kept, and the server refuses ones over the second. */
const LONG = 1_500, LONGEST = 3_500;

/** A short name for a long text. The same text always has the same one, so an address can be made again. */
function shortOf(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 2_654_435_761);
    b = Math.imul(b ^ text.charCodeAt(i), 1_597_334_677);
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

/** Where words are read. The page there reads them only when they were not read yet. */
export function addressOf(typed: Typed, tab: Tab): string {
  const query = new URLSearchParams({ said: typed.said });
  for (const { question, answer, picked, beside } of typed.answers) {
    if (!beside) query.append("question", question);
    query.append(beside ? "beside" : picked ? "picked" : "answer", answer);
  }
  const { length } = query.toString();
  if (length <= LONG) return `/ask?${query}`;
  const name = shortOf(keyOf(typed)), key = `words:${name}`;
  if (tab.text(key) === undefined) tab.set(key, typed);
  // Where nothing can be kept, a long address is better than words a reload would lose.
  return tab.stored(key) || length > LONGEST ? `/ask?words=${name}` : `/ask?${query}`;
}

export function typedIn(query: URLSearchParams, tab: Tab): Typed | undefined {
  const kept = query.get("words"), said = query.get("said")?.trim();
  if (kept) return tab.get<Typed>(`words:${kept}`);
  if (!said) return undefined;
  const answers: Answered[] = [];
  let question = "";
  // Each answer comes right after its question, and what was typed beside a pick right after that.
  for (const [name, value] of query) {
    if (name === "question") question = value;
    else if (name === "answer") answers.push({ question, answer: value });
    else if (name === "picked") answers.push({ question, answer: value, picked: true });
    else if (name === "beside") answers.push({ question, answer: value, beside: true });
  }
  return { said, answers };
}

/** What somebody answers when their words were taken for a request that is here already. */
export const ELSE = "No, it's something else.";

/** A finish line is one line, however it was typed or pasted. The empty ones are no lines. */
export const linesOf = (typed: string[]) => typed.map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
