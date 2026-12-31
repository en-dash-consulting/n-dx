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
}
export interface Typed {
  said: string;
  /** The oldest first. */
  answers: Answered[];
}

/** The answers under the question each is for. A pick and what was typed beside it are one answer. */
export function byQuestion(answers: Answered[]): { question: string; answers: string[] }[] {
  const rounds: { question: string; answers: string[] }[] = [];
  for (const { question, answer } of answers) {
    const last = rounds.at(-1);
    if (last?.question === question) last.answers.push(answer);
    else rounds.push({ question, answers: [answer] });
  }
  return rounds;
}

/**
 * How it is sent. The contract takes one question with its answer, so what was
 * answered before goes along under the newest answer, each under its question.
 */
export function sentAs({ said, answers }: Typed): AppActs["read"] {
  const [last, ...before] = byQuestion(answers).reverse();
  if (!last) return { said };
  const under = before.map((round) => [round.question, ...round.answers].filter(Boolean).join("\n"));
  return { said, ...(last.question ? { question: last.question } : {}), answer: [last.answers.join("\n"), ...under].join("\n\n") };
}

/** What everything about these words and answers is kept under. */
export const ASKED = "asked:";
export const keyOf = ({ said, answers }: Typed) =>
  `${ASKED}${JSON.stringify([said, ...answers.flatMap(({ question, answer }) => [question, answer])])}`;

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
  for (const { question, answer, picked } of typed.answers) {
    query.append("question", question);
    query.append(picked ? "picked" : "answer", answer);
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
  // Each answer comes right after its question.
  for (const [name, value] of query) {
    if (name === "question") question = value;
    else if (name === "answer") answers.push({ question, answer: value });
    else if (name === "picked") answers.push({ question, answer: value, picked: true });
  }
  return { said, answers };
}

/** What somebody answers when their words were taken for a request that is here already. */
export const ELSE = "No, it's something else.";

/** A finish line is one line, however it was typed or pasted. The empty ones are no lines. */
export const linesOf = (typed: string[]) => typed.map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
