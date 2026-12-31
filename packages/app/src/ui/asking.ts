import type { AppActs, Reading } from "../contract.js";
import type { Tab } from "./kept.js";

/*
 * THE WORDS SOMEBODY TYPED, ON THEIR WAY TO BEING A REQUEST. They are in the
 * address when they are short, so Back and a reload have them, and kept for
 * the tab when they are not. What came of reading them is kept beside them,
 * since each reading is a model call.
 */
export type Typed = AppActs["read"];

/** What is kept about words that were read: the answer, and what the person changed in a draft or began to type. */
export interface Read {
  reading?: Reading;
  /** The finish lines as the person left them. */
  done?: string[];
  /** The part they chose, and "" for none. */
  part?: string;
  /** An answer of their own that isn't sent yet. */
  answer?: string;
  /** The words as they are being changed. Empty when they are not. */
  again?: string;
}

/** Longer addresses than this are not made. */
const LONGEST = 1_500;
/** What is typed on Home or on an empty Ask, until it is saved. */
export const TYPING = "typing";

const startOf = (said: string) => `read:[${JSON.stringify(said)},`;
export const keyOf = ({ said, question, answer }: Typed) =>
  `${startOf(said)}${JSON.stringify(question ?? null)},${JSON.stringify(answer ?? null)}]`;
const savedKey = (said: string) => `saved:${JSON.stringify(said)}`;

/** Where words are read. The page there reads them only when they were not read yet. */
export function addressOf(typed: Typed, tab: Tab): string {
  const query = new URLSearchParams();
  for (const name of ["said", "question", "answer"] as const) if (typed[name]) query.set(name, typed[name]);
  if (query.toString().length > LONGEST) {
    const key = Date.now().toString(36);
    // Where nothing can be kept, a long address is better than lost words.
    if (tab.set(`words:${key}`, typed)) return `/ask?words=${key}`;
  }
  return `/ask?${query}`;
}

export function typedIn(query: URLSearchParams, tab: Tab): Typed | undefined {
  const kept = query.get("words"), said = query.get("said")?.trim();
  if (kept) return tab.get<Typed>(`words:${kept}`);
  const question = query.get("question"), answer = query.get("answer");
  return said ? { said, ...(question ? { question } : {}), ...(answer ? { answer } : {}) } : undefined;
}

/**
 * The same words with an answer to one more question. The contract takes one
 * question with its answer, so what was answered before goes along under the
 * new answer, and all of it is saved with the request.
 */
export function answered({ said, question, answer }: Typed, asked: string, own: string): Typed {
  const before = answer ? `\n\n${question ? `${question}\n` : ""}${answer}` : "";
  return { said, question: asked, answer: `${own.trim()}${before}` };
}

/** What somebody answers when their words were taken for a request that is here already. */
export const ELSE = "No, it's something else.";

/** Whether other words are typed there that aren't used yet. Saving would let go of them. */
export const isChanging = ({ again = "" }: Read, { said }: Typed) => again.trim() !== "" && again.trim() !== said;

/** What was typed on Home follows the words as they change, so it is let go of when the new ones are saved. */
export function reworded(said: string, next: string, tab: Tab): void {
  if (tab.get<{ said: string }>(TYPING)?.said.trim() === said) tab.set(TYPING, { said: next });
}

/** Lets go of words that were saved, and of everything that was read from them. Back then finds the request they became. */
export function letGo(said: string, id: string | undefined, tab: Tab): void {
  tab.forget(startOf(said));
  if (tab.get<{ said: string }>(TYPING)?.said.trim() === said) tab.forget(TYPING);
  if (id) tab.set(savedKey(said), { id });
}
/** The request these words became in this tab, unless the person said they mean something else. */
export const savedAs = ({ said, answer }: Typed, tab: Tab): string | undefined =>
  (answer?.includes(ELSE) ? undefined : tab.get<{ id: string }>(savedKey(said))?.id);

/** A finish line is one line, however it was typed or pasted. The empty ones are no lines. */
export const linesOf = (typed: string[]) => typed.map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
