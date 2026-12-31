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
/** In a code span: a program and what it is given, with or without variables before it. */
const COMMAND_SPAN = new RegExp(`^\\s*(?:\\$\\s+)?(?:\\w+=\\S*\\s+)*${PROGRAM}\\s+\\S`, "i");
/** In a sentence, where "git call", "make sure" and "node" are only words. */
const COMMAND_SAID = new RegExp([
  `\\b(?:re)?run(?:ning)?\\s+${PROGRAM}(?![\\w-])`,
  "\\b(?:npm|pnpm|yarn)\\s+(?:test|run|install|i|ci|add|start|build|exec|dlx|publish|pack|audit|update|remove|link)\\b",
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

/** Longer than this is no sentence, and slow to judge. */
const LONGEST_PROSE = 1_000;
/** Programs whose name is no ordinary word. */
const TOOL = new RegExp("(?:^|[^\\w./-])(?:ndx|hench|rex|sourcevision|git|gh|npm|npx|pnpm|pnpx|yarn|bunx?|deno|docker|podman"
  + "|kubectl|helm|terraform|ansible|cargo|rustup|pip3?|pipx|uv|rake|mvn|gradlew?|dotnet|cmake|sudo|brew|curl|wget|ssh|scp|rsync"
  + "|bash|zsh|sh|chmod|chown|mkdir|rm|mv|cp|grep"
  + "|awk|sed|xargs|vitest|jest|mocha|playwright|cypress|pytest|eslint|prettier|tsc|tsx|vite|webpack|psql|mysql|sqlite3|xcodebuild|adb"
  + "|systemctl|launchctl)(?![\\w-]|\\.\\w)", "i");
/** A program whose name is also a word, with what it is given. */
const TOOL_GIVEN = new RegExp([
  `\\b(?:us(?:e|es|ed|ing)|call(?:s|ed|ing)?|with|via)\\s+${PROGRAM}\\s+(?!(?:and|or|is|in|on|for|to|as)\\b)[a-z]`,
  "\\b(?:node|python3?|ruby|perl|php|java|go)\\s+[\\w-]+\\.\\w",
  "\\bmake\\s+(?:build|install|test|clean)\\b",
  "\\b(?:claude|codex)\\s+(?:login|logout|auth|mcp|update|doctor|config|exec|resume)\\b",
  "\\b\\w+=\\S",
].join("|"), "i");
/** Told to run something: what follows "run" is not one of the words that go on with a sentence. */
const TOLD_TO_RUN = new RegExp("(?:^|[.:;,(]\\s*|\\b(?:to|can|could|should|must|may|will|then|and|or|you|first|please)\\s+)"
  + "(?:re-?)?(?:run|execute|invoke|type)\\s+"
  + "(?!(?:the|an?|its?|this|that|these|them|each|every|all|again|once|at|on|in|is|was|as|by|for|from|with|to|and|or|of|so|when|while|until"
  + "|before|after|only|first|now)\\b)[a-z]", "i");
/** A capital letter, a word sentences start with, or a name from the code: `total`, readTotal or total(). */
const SENTENCE_START = new RegExp("^[\"“(]?(?:\\p{Lu}|`|[\\w$]*(?:[A-Z_][\\w$]*|\\(\\)|\\.\\w)"
  + "|(?:the|an?|it|its|this|that|these|those|there|no|not|nothing|same|already|only|when|if|because|both|all|each)\\s)", "u");
const SHELL_MARK = /&&|\|\||\s\|\s|\$[\w({]|\s>{1,2}\s/;
const NO_PATH = /\b(?:and\/or|either\/or|i\/o|n\/a|\d+\/\d+)\b/gi;
/** "src/a.ts", "packages/web" and "src\a.ts", once what is no path is out. */
const ANY_PATH = /\/\S|\\\w/;

/**
 * Whether what an AI wrote reads as plain prose. No list has every program, so
 * this looks at the shape too, and what could be a command, an option or a path
 * is taken for one. Leaving a sentence out costs little.
 */
export function readsAsProse(text: string): boolean {
  if (text.length > LONGEST_PROSE) return false;
  const pieces = text.split(/`+/);
  const unclearSpan = pieces.length % 2 === 0 || pieces.some((piece, at) => at % 2 === 1 && /\s/.test(piece));
  return SENTENCE_START.test(text) && !unclearSpan && !namesHowTo(text)
    && ![TOOL, TOOL_GIVEN, TOLD_TO_RUN, SHELL_MARK].some((sign) => sign.test(text)) && !ANY_PATH.test(text.replace(NO_PATH, ""));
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
