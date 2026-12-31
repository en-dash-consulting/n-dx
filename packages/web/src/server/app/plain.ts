/**
 * Whether words somebody else recorded may be shown to a person as they are.
 * Nothing is ever cut out of them to save the rest. Pure.
 *
 * @module web/server/app/plain
 */

/** Programs somebody types at a prompt. */
const PROGRAM = "(?:n-?dx|npx|npm|pnpm|yarn|bunx?|deno|node|git|gh|docker|podman|python3?|pip3?|uv|cargo|go|make|cmake|mvn|gradle|dotnet"
  + "|brew|apt|sudo|curl|wget|ssh|bash|zsh|sh|cd|ls|cat|rm|mv|cp|mkdir|chmod|grep|sed|kill|claude|codex|hench|rex|sourcevision|sv"
  + "|vitest|jest|playwright|pytest|eslint|prettier|tsc|tsx|vite|turbo)";
/**
 * In a code span, with or without variables before it: a program and what it is
 * given, a script by its path, or nothing but bare words, as a program not
 * listed is written.
 */
const COMMAND_SPAN = new RegExp(
  `^\\s*(?:\\$\\s+)?(?:\\w+=\\S*\\s+)*(?:${PROGRAM}\\s+\\S|\\.{1,2}/\\S+\\s+\\S|[a-z][\\w-]*(?:\\s+[a-z][\\w:./-]*)+\\s*$)`, "i",
);
/** In a sentence, where "git call", "make sure" and "node" are only words. */
const COMMAND_SAID = new RegExp([
  `\\b(?:re)?run(?:ning)?\\s+${PROGRAM}(?![\\w-])`,
  // What follows can be any script of the project's own.
  "\\b(?:npm|pnpm|yarn)\\s+(?!(?:is|was|and|or|packages?|scripts?|registry|workspaces?)\\b)[a-z]",
  "\\b(?:ndx|hench|rex|sourcevision|sv)\\s+[a-z]",
  "\\b(?:node|deno|bun|tsx|python3?|bash|zsh|sh)\\s+\\S+\\.(?:[cm]?[jt]sx?|py|sh)\\b",
  "\\bgit\\s+(?:add|apply|bisect|branch|checkout|cherry-pick|clean|clone|commit|config|diff|fetch|init|log|ls-files|merge|pull|push"
    + "|rebase|reset|restore|rev-list|rev-parse|revert|rm|show|stash|status|switch|tag|worktree)\\b",
  "\\bn-?dx\\s+(?:add|analyze|ci|config|export|init|plan|refresh|rex|hench|sv|start|status|trust|usage|work)\\b",
  "\\b(?:npx|bunx|sudo)\\s+\\S",
  "\\b(?:docker|cargo|gh|pip3?|brew)\\s+(?:run|build|test|install|compose|exec|pr|api|issue|check)\\b",
].join("|"), "i");
const OPTION = /(?:^|[^\w-])--?[a-z][\w-]*/i;
const FULL_PATH = new RegExp([
  // From the root, but not "packages/web/src/a.ts", "and/or" or "</b>".
  "(?:^|[^\\w.)\\]}<*@-])\\/[\\w.~@-]",
  // From a home folder, a drive, a network share or a variable.
  "~[\\\\/]",
  "(?:^|[^a-z])[a-z]:[\\\\/]",
  "\\\\\\\\\\w",
  "\\$\\{?\\w+\\}?[\\\\/]",
  "%\\w+%",
].join("|"), "i");

/** Whether `text` names an option, a command or a full path. When it is not clear, it does. */
export function namesHowTo(text: string): boolean {
  // Between two marks is a code span. After an odd number of them, the last piece could be one.
  const pieces = text.split(/`+/);
  const words = pieces.join(" ");
  return pieces.some((piece, at) => at % 2 === 1 && COMMAND_SPAN.test(piece))
    || COMMAND_SAID.test(words) || OPTION.test(words) || FULL_PATH.test(words);
}

/** Words for what is inside n-dx, which a person never reads. */
const INTERNAL = /\b(?:zones?|epics?|change records?|worktrees?|PRD|louvain|cohesion|coupling|hench|sourcevision)\b/i;
const MONEY = /[$€£]\s?\d/;

/** Whether recorded words can be shown to somebody who knows nothing of n-dx's insides. */
export function isPlain(text: string): boolean {
  return !INTERNAL.test(text) && !MONEY.test(text) && !namesHowTo(text);
}

/** "1 file", "3 files". */
export function counted(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "a", "a and b", "a, b, c and 2 more". */
export function listed(names: readonly string[], most = 3): string {
  const shown = names.length > most ? [...names.slice(0, most), `${names.length - most} more`] : names;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}
