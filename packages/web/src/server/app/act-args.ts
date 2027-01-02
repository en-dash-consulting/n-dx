/**
 * The one argument shape each act accepts, and what a person is told when what
 * was sent does not fit it.
 *
 * Every refusal is a whole sentence, because the pages show it as it is. Keys
 * nobody declared are refused too: a page that sends one expects it to matter.
 * A draft may come back edited, so its limits are wider than those the model
 * is held to (`read-request.ts`).
 *
 * @module web/server/app/act-args
 */

import { z } from "zod";
import type { Answered, AppActs, Draft } from "../../shared/index.js";

const MAX_SAID = 4_000;
const MAX_LINE = 300;
const MAX_LINES = 20;
/** More than anybody is asked: two, and then a best guess. */
const MAX_ANSWERS = 10;

const MIXED_UP = "Something in what was sent could not be read, so nothing was changed.";
const TOO_LONG = "That is too long. Say it in fewer words.";
const TOO_MANY = "That is too many lines at once. Split it into smaller requests.";
const NO_WORDS = "Say what you want to change first.";
const NO_FINISH = "Say at least one way to know it is finished.";

const words = (max: number, empty: string) => z.string({ error: MIXED_UP }).trim().min(1, empty).max(max, TOO_LONG);
const lines = (max: number) => z.array(words(MAX_LINE, "One of the lines is empty. Fill it in or take it out."), { error: MIXED_UP })
  .max(max, TOO_MANY);
const id = z.string({ error: MIXED_UP }).trim().min(1, MIXED_UP).max(200, MIXED_UP);
const question = words(MAX_LINE, MIXED_UP).optional();
const answer = words(MAX_SAID, "The answer is empty.").optional();
const before = z.array(z.strictObject({ question, answer: words(MAX_SAID, MIXED_UP) }, { error: MIXED_UP }), { error: MIXED_UP })
  .max(MAX_ANSWERS, MIXED_UP).optional();
const done = lines(MAX_LINES).min(1, NO_FINISH);
const yesOrNo = z.boolean({ error: MIXED_UP }).optional();

const draft: z.ZodType<Draft> = z.strictObject({
  label: words(120, "Give the request a name."),
  plain: words(1_000, "Say what will be different."),
  done,
  plan: lines(MAX_LINES),
  part: id.optional(),
  fix: yesOrNo,
  assumed: words(MAX_LINE, MIXED_UP).optional(),
}, { error: MIXED_UP });

/** The acts this server has. */
export type ServedAct =
  | "read" | "save" | "agree" | "sort-into" | "build-sooner" | "build-now" | "stop-build" | "carry-on" | "files-back" | "files-fine"
  | "save-files" | "my-version-back" | "try-it" | "stop-trying";

/** As many as a page offers at once. */
const MAX_FILES = 200;
const file = { path: z.string({ error: MIXED_UP }).min(1, MIXED_UP).max(4_096, MIXED_UP), fingerprint: id };
const files = <T>(shape: z.ZodType<T>) => z.array(shape, { error: MIXED_UP }).min(1, "Choose a file first.").max(MAX_FILES, MIXED_UP);

const named = z.strictObject({ id }, { error: MIXED_UP });

const SHAPES: { [K in ServedAct]: z.ZodType<AppActs[K]> } = {
  read: z.strictObject({ said: words(MAX_SAID, NO_WORDS), before, question, answer }, { error: MIXED_UP }),
  save: z.strictObject({
    said: words(MAX_SAID, NO_WORDS), before, question, answer, draft: draft.optional(), build: yesOrNo,
  }, { error: MIXED_UP }),
  // The plan's own question comes back as it was shown, however long it is. An empty one is never shown.
  agree: z.strictObject({
    id, done: done.optional(), question: z.string({ error: MIXED_UP }).refine((sent) => sent.trim() !== "", MIXED_UP).optional(), answer,
  }, { error: MIXED_UP })
    .refine((args) => (args.question === undefined) === (args.answer === undefined), MIXED_UP)
    .refine((args) => args.done !== undefined || args.answer !== undefined, NO_FINISH),
  "sort-into": z.strictObject({ id, part: id, fix: yesOrNo, fixes: id.optional(), all: yesOrNo }, { error: MIXED_UP })
    .refine(({ fix, fixes, all }) => (fix !== false || (fixes === undefined && !all)) && !(all && fixes !== undefined), MIXED_UP),
  "build-sooner": named,
  "build-now": z.strictObject({
    id, without: z.array(z.enum(["unsaved-work", "no-tests", "blocked"], { error: MIXED_UP }), { error: MIXED_UP }).max(3, MIXED_UP).optional(),
  }, { error: MIXED_UP }),
  "stop-build": named,
  "carry-on": named,
  "files-back": named,
  "files-fine": named,
  "save-files": z.strictObject({
    id, files: files(z.strictObject({ ...file, staged: id.optional(), mine: id.optional() }, { error: MIXED_UP })),
  }, { error: MIXED_UP }),
  "my-version-back": z.strictObject({ id, files: files(z.strictObject({ ...file, mine: id }, { error: MIXED_UP })) }, { error: MIXED_UP }),
  "try-it": named,
  "stop-trying": z.strictObject({}, { error: MIXED_UP }),
};

/** Everything the person was asked and answered about their words, oldest first. */
export function answersIn({ before = [], question, answer }: AppActs["read"]): Answered[] {
  return answer ? [...before, { ...(question ? { question } : {}), answer }] : before;
}

export function isServed(name: string): name is ServedAct {
  return Object.hasOwn(SHAPES, name);
}

/** The arguments of `name`, checked, or why they were refused in one sentence. */
export function argsOf<K extends ServedAct>(name: K, sent: unknown): { args: AppActs[K] } | { refused: string } {
  const checked = SHAPES[name].safeParse(sent);
  return checked.success ? { args: checked.data } : { refused: checked.error.issues[0]?.message ?? MIXED_UP };
}
