import type { AppActs, Draft, Reading } from "../contract.js";
import { addressOf, ASKED, ELSE, keyOf, linesOf, sentAs, type Answered, type Typed } from "./asking.js";
import { useKept, useTab, type Tab } from "./kept.js";

/*
 * WHAT WAS TYPED WHILE ASKING, AND WHICH OF IT IS IN NO SAVED REQUEST.
 *
 * There is one entry for each set of words and answers. What somebody typed in
 * it is told apart piece by piece, and a save writes down the pieces it sent.
 * An entry is let go of only when every piece of it was sent, so nothing has to
 * know in which order things were pressed. Going on takes the pieces along, and
 * an entry whose pieces are all in another one is not listed a second time.
 */
export interface Entry {
  typed: Typed;
  /** When it was last changed, to list the newest first. */
  at: number;
  /** The first words this came from. */
  root?: string;
  /** Its words were changed into other ones, and weren't asked again since. They aren't listed. */
  replaced?: boolean;
  /** What came of reading it. Each reading is a model call, so it is kept. */
  reading?: Reading;
  /** The finish lines as the person left them. */
  done?: string[];
  /** Finish lines of theirs from before these words were read. They go into the draft. */
  lines?: string[];
  /** The part they chose, and "" for none. */
  part?: string;
  /** When they chose it. It is taken along with the part, so that the newest choice wins wherever it was made. */
  chosen?: number;
  /** An answer of their own that isn't sent yet. */
  answer?: string;
  /** The words as they are being changed. Empty when they are not. */
  again?: string;
}

export interface Piece { of: "words" | "answer" | "line" | "part"; text: string; about?: string }
interface Saved { id?: string; key: string; root: string; said: string; pieces: string[] }
const SAVES = "saves";
/** What is typed on Home or on an empty Ask. */
const TYPING = "typing";

const rootOf = (e: Entry) => e.root ?? e.typed.said;
const nameOf = (root: string, { of, text, about = "" }: Piece) => JSON.stringify([root, of, about, text]);
const words = (text: string): Piece => ({ of: "words", text });
const answered = ({ question, answer }: Answered): Piece => ({ of: "answer", text: answer, about: question });
const drafted = ({ reading }: Entry) => (reading?.of === "draft" ? reading.draft : undefined);

/** Whether other words are typed there that aren't used yet. Going on would leave them behind. */
export const isChanging = ({ again = "", typed }: Entry) => again.trim() !== "" && again.trim() !== typed.said;

/** The answers, with the one of their own that isn't sent yet. */
export function withOwn({ typed, answer = "", reading }: Entry): Typed {
  const own = answer.trim(), question = reading?.of === "asking" ? reading.asking.ask : "";
  return own ? { ...typed, answers: [...typed.answers, { question, answer: own }] } : typed;
}

/** The finish lines somebody wrote, without the ones that were read. */
function ownLines(e: Entry): string[] {
  const read = linesOf(drafted(e)?.done ?? []);
  return linesOf(e.done ?? e.lines ?? []).filter((line) => !read.includes(line));
}
/** The finish lines of a draft as they are shown: the ones that were read, and theirs. */
export const linesIn = (e: Entry, draft: Draft) =>
  e.done ?? [...draft.done, ...(e.lines ?? []).filter((line) => !linesOf(draft.done).includes(line))];
/** The part somebody chose, when it isn't the one that was read. */
const ownPart = (e: Entry) => ((e.part ?? "") === (drafted(e)?.part ?? "") ? undefined : e.part);

/** Everything in it that somebody typed or chose. */
function piecesOf(e: Entry): Piece[] {
  const part = ownPart(e);
  return [
    words(e.typed.said), ...withOwn(e).answers.filter((a) => !a.picked).map(answered),
    ...ownLines(e).map((text): Piece => ({ of: "line", text })),
    ...(part === undefined ? [] : [{ of: "part" as const, text: part }]),
    ...(isChanging(e) ? [words(e.again!.trim())] : []),
  ];
}

const savesIn = (tab: Tab) => tab.get<Saved[]>(SAVES) ?? [];
const sentIn = (tab: Tab) => new Set(savesIn(tab).flatMap((s) => s.pieces));
const entriesIn = (tab: Tab) => tab.keys(ASKED).map((key) => ({ key, entry: tab.get<Entry>(key)! }));
const isItsWords = (e: Entry, { of, text }: Piece) => of === "words" && text === e.typed.said;
const leftOf = (e: Entry, sent: ReadonlySet<string>) =>
  piecesOf(e).filter((p) => !sent.has(nameOf(rootOf(e), p)) && !(e.replaced && isItsWords(e, p)));

/** What is in an entry and in no saved request. Its first words are, once a request was made of them. */
export const leftIn = (e: Entry, tab: Tab) => leftOf(e, sentIn(tab));

export interface Unsaved { key: string; entry: Entry; left: Piece[] }
/** What was typed and is in no saved request, the newest first, without what is in the field on Home already. */
export function unsavedIn(tab: Tab): Unsaved[] {
  const found = sentIn(tab), field = tab.get<{ said: string }>(TYPING)?.said.trim(), rows: Unsaved[] = [];
  const all = entriesIn(tab).map(({ key, entry }) => {
    // Words that were replaced are not held here, or they would hide the same ones when they are asked again.
    const root = rootOf(entry), held = [...leftOf(entry, new Set()), ...entry.typed.answers.map(answered)];
    return { key, entry, holds: new Set(held.map((p) => nameOf(root, p))) };
  });
  // One that holds everything another holds comes before it.
  for (const { key, entry, holds } of all.sort((a, b) => b.holds.size - a.holds.size || b.entry.at - a.entry.at)) {
    const left = leftOf(entry, found);
    if (!left.length || left.every((p) => p.of === "words" && p.text === field)) continue;
    rows.push({ key, entry, left });
    holds.forEach((name) => found.add(name));
  }
  return rows.sort((a, b) => b.entry.at - a.entry.at);
}
/** The ones that began with the words of a saved request. */
export function leftBeside(id: string, tab: Tab): Unsaved[] {
  const roots = savesIn(tab).filter((s) => s.id === id).map((s) => s.root);
  return unsavedIn(tab).filter(({ entry }) => roots.includes(rootOf(entry)));
}

/** Brings back what was discarded, beside whatever was typed since. */
export type BringBack = () => void;
/** Discards an entry, and the ones that weren't listed because this one holds what is in them. */
export function discard(key: string, tab: Tab): BringBack {
  const others = new Set(unsavedIn(tab).map((row) => row.key)), gone: [string, Entry | undefined][] = [];
  const drop = (name: string) => {
    gone.push([name, tab.get<Entry>(name)]);
    tab.drop(name);
  };
  drop(key);
  for (let more = unsavedIn(tab); more.some((row) => !others.has(row.key)); more = unsavedIn(tab)) {
    for (const row of more) if (!others.has(row.key)) drop(row.key);
  }
  return () => gone.forEach(([name, was]) => was && tab.set(name, { ...was, ...tab.get<Entry>(name) }));
}

/** Writes down what a save sent, and lets go of what has nothing else in it. Whatever was typed since stays. */
export function saved(key: string, typed: Typed, { before, answer, draft }: AppActs["save"], id: string | undefined, tab: Tab): void {
  const entry = tab.get<Entry>(key) ?? { typed, at: 0 }, root = rootOf(entry), { said } = typed;
  const all = sentAs(typed), sentThem = JSON.stringify([before, answer]) === JSON.stringify([all.before, all.answer]);
  const pieces: Piece[] = [
    words(said), ...(sentThem ? typed.answers.map(answered) : []),
    ...linesOf(draft?.done ?? []).map((text): Piece => ({ of: "line", text })),
    ...(draft ? [{ of: "part" as const, text: draft.part ?? "" }] : []),
  ];
  const one: Saved = { ...(id ? { id } : {}), key: keyOf(typed), root, said, pieces: pieces.map((p) => nameOf(root, p)) };
  tab.set(SAVES, [...savesIn(tab), one]);
  const sent = sentIn(tab);
  for (const { key: name, entry: other } of entriesIn(tab)) {
    if (rootOf(other) !== root) continue;
    // Words that were replaced weren't sent, and their page can be open.
    if (!leftOf({ ...other, replaced: false }, sent).length) tab.drop(name);
  }
  if (tab.get<{ said: string }>(TYPING)?.said.trim() === said) tab.drop(TYPING);
}

/** The request these words became in this tab, unless the person said they mean something else. */
export function savedAs(typed: Typed, tab: Tab): string | undefined {
  const newest = savesIn(tab).reverse(), same = newest.find((s) => s.key === keyOf(typed));
  if (same || typed.answers.some((a) => a.answer === ELSE)) return same?.id;
  return newest.find((s) => s.said === typed.said)?.id;
}

/** Goes on from an entry to other words or one more answer, with the finish lines and the part that are theirs. */
export function goOn(from: Entry, to: Typed, tab: Tab): void {
  const key = keyOf(to), there = tab.get<Entry>(key), { part, chosen = 0, typed: { said } } = from;
  const own = ownLines(from), changed = to.said !== said;
  const and = (lines: string[]) => [...lines, ...own.filter((line) => !lines.includes(line))];
  const next: Entry = {
    root: rootOf(from), ...there, typed: to, at: Date.now(), replaced: false,
    ...(there?.done ? { done: and(there.done) } : { lines: and(there?.lines ?? []) }),
  };
  if (part !== undefined && chosen > (there?.chosen ?? 0)) Object.assign(next, { part, chosen });
  tab.set(key, next);
  // The old words are replaced under every answer they were given.
  for (const { key: name, entry } of changed ? entriesIn(tab) : []) {
    if (rootOf(entry) === rootOf(from) && entry.typed.said === said) tab.set(name, { ...entry, replaced: true });
  }
  // What was typed on Home follows the words as they change, so it isn't asked for a second time from there.
  if (changed && tab.get<{ said: string }>(TYPING)?.said.trim() === said) tab.set(TYPING, { said: to.said });
}

/** Where words that were just typed are read. Ones that were replaced before are wanted after all, so they are listed again. */
export function askNew(said: string, tab: Tab): string {
  const typed: Typed = { said, answers: [] }, key = keyOf(typed), there = tab.get<Entry>(key);
  if (there?.replaced) tab.set(key, { ...there, at: Date.now(), replaced: false });
  return addressOf(typed, tab);
}

/** What is typed on Home and on an empty Ask, which are one field. */
export function useTyping(): readonly [string, (said: string) => void] {
  const [{ said }, keep] = useKept(TYPING, { said: "" }), tab = useTab();
  return [said, (next) => (next ? keep({ said: next }) : tab.drop(TYPING))];
}

/* ---------------------------------------- what a saved request still lacks */

/** What was typed on /ask/<id>, or picked in its row of pending work, and isn't sent yet. */
export interface Unsent {
  /** The request's name, for when it is no longer there to ask. */
  label?: string;
  /** By the question each answers, since another can take its place. */
  answers?: Record<string, string>;
  done?: string[];
  part?: string;
}
const SETTLING = "settle:";
export const settling = (id: string) => `${SETTLING}${id}`;

/** The questions something was typed under. */
export const answeredIn = ({ answers = {} }: Unsent) => Object.keys(answers).filter((question) => answers[question]!.trim());
export function piecesUnsent(unsent: Unsent): Piece[] {
  return [
    ...answeredIn(unsent).map((about): Piece => ({ of: "answer", text: unsent.answers![about]!.trim(), about })),
    ...linesOf(unsent.done ?? []).map((text): Piece => ({ of: "line", text })),
    ...(unsent.part ? [{ of: "part" as const, text: unsent.part }] : []),
  ];
}
export function useUnsent(id: string, label?: string): readonly [Unsent, (patch: Unsent) => void] {
  const [unsent, keep] = useKept<Unsent>(settling(id), {});
  return [unsent, (patch) => keep({ ...patch, ...(label ? { label } : {}) })];
}

/** Lets go of what an act sent about a request, and of nothing that was typed since. `question` is the one it answered. */
export function settled(sent: { id: string; answer?: string; done?: string[]; part?: string }, tab: Tab, question = ""): void {
  const was = tab.get<Unsent>(settling(sent.id));
  if (!was) return;
  const answers = Object.entries(was.answers ?? {}).filter(([asked, text]) => asked !== question || text.trim() !== sent.answer);
  const left: Unsent = {
    ...was, answers: Object.fromEntries(answers),
    ...(sent.done ? { done: linesOf(was.done ?? []).filter((line) => !sent.done!.includes(line)) } : {}),
    ...(sent.part && was.part === sent.part ? { part: "" } : {}),
  };
  if (left.done && !left.done.length) delete left.done;
  if (piecesUnsent(left).length) tab.set(settling(sent.id), left);
  else tab.drop(settling(sent.id));
}

/** Discards what was typed about a request, or one piece of it. */
export function discardUnsent(id: string, what: Unsent, tab: Tab): BringBack {
  const { answers = {}, done = [], part } = what, key = settling(id);
  for (const [question, text] of Object.entries(answers)) settled({ id, answer: text.trim() }, tab, question);
  settled({ id, ...(done.length ? { done: linesOf(done) } : {}), ...(part ? { part } : {}) }, tab);
  return () => {
    const now = tab.get<Unsent>(key) ?? {}, chosen = now.part || part;
    // Where something was typed in the same place since, both stay.
    const both = Object.entries(answers).map(([asked, text]) => [asked, [text, now.answers?.[asked]].filter((x) => x?.trim()).join("\n")]);
    const lines = [...linesOf(done), ...linesOf(now.done ?? [])];
    tab.set(key, {
      ...what, ...now, answers: { ...now.answers, ...Object.fromEntries(both) },
      ...(lines.length ? { done: lines } : {}), ...(chosen ? { part: chosen } : {}),
    });
  };
}

export const unsentIn = (tab: Tab): { id: string; unsent: Unsent; left: Piece[] }[] =>
  tab.keys(SETTLING).map((key) => {
    const unsent = tab.get<Unsent>(key)!;
    return { id: key.slice(SETTLING.length), unsent, left: piecesUnsent(unsent) };
  }).filter((row) => row.left.length);

/** Whether a reload would lose something that was typed, because this browser doesn't keep it. */
export const isAtRisk = (tab: Tab) => [ASKED, SETTLING, TYPING].some((start) => tab.keys(start).some((key) => !tab.stored(key)));
