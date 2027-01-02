import type { Finding } from "../source/trust.js";
import { count, list } from "./words.js";

/*
 * WHAT EACH WIDER SETTING MEANS, in a sentence a newcomer understands and that
 * never softens it. One finding can say several things: whatever is more
 * serious than the rest of it gets a line of its own. The codes and how their
 * values are written are packages/llm-client/src/repo-trust.ts's.
 */
export interface Line {
  /** How serious it is. The lowest comes first. */
  rank: number;
  /** Ends in a colon when `names` come after it. */
  said: string;
  names: string[];
  /** For whoever wants to know more: the finding's own words, and the values this line is about. */
  message: string;
  values: string[];
  /** Nobody could say it in plain words, so its details are open. */
  unknown?: true;
}

const NEVER_ASKS = 0, WHERE_IT_GOES = 1, PROGRAMS = 2, PRIVATE = 3, RUNS_MORE = 4, KEPT_OUT = 5, UNASKED = 6, LESS_CHECKED = 7;
const YOUR_LOGIN = 8, OTHERS = 9, NOT_YOURS = 10, LANGUAGE = 11, UNKNOWN = 12;

const BYPASS = "The AI never asks before it acts";
const BYPASSES = "permissionMode=bypassPermissions";

/** "llm.claude.cli_path=/opt/claude" as its two halves. The first one is n-dx's own word. */
const keyOf = (value: string) => value.split("=")[0]!.trim();
const setTo = (value: string) => value.slice(value.indexOf("=") + 1).trim();

type Said = Pick<Line, "rank" | "said"> & { names?: string[]; of?: string[] };
/** A sentence that names what it is about, or nothing when there is nothing to name. */
const naming = (rank: number, said: string, names: string[], of = names): Said[] =>
  (names.length ? [{ rank, said: `${said}:`, names: [...new Set(names)], of }] : []);

function routing(values: string[]): Said[] {
  const to = values.filter((v) => keyOf(v).endsWith("api_endpoint")), own = values.filter((v) => keyOf(v).endsWith(".auth"));
  const as = values.filter((v) => !to.includes(v) && !own.includes(v));
  return [
    ...naming(WHERE_IT_GOES, "This project chooses the address your AI key is sent to", to.map(setTo), to),
    ...naming(WHERE_IT_GOES, "This project chooses which private value on your computer is sent as your AI key", as.map(setTo), as),
    ...(own.length ? [{ rank: WHERE_IT_GOES, said: "This project has n-dx use the AI key you saved on this computer.", of: own }] : []),
  ];
}

function settings(values: string[]): Said[] {
  const modes = values.filter((v) => v.startsWith("defaultMode=")), sets = values.filter((v) => v.startsWith("env."));
  const starts = values.filter((v) => v === "hooks"), never = modes.filter((v) => setTo(v) === "bypassPermissions");
  const edits = modes.filter((v) => setTo(v) === "acceptEdits"), others = modes.filter((v) => !never.includes(v) && !edits.includes(v));
  const may = values.filter((v) => ![modes, sets, starts].some((some) => some.includes(v)));
  return [
    ...(never.length ? [{ rank: NEVER_ASKS, said: `${BYPASS}.`, of: never }] : []),
    ...naming(WHERE_IT_GOES, "This project changes how the AI is set up, which can also change where what you ask is sent",
      sets.map((v) => v.slice("env.".length)), sets),
    ...(starts.length
      ? [{ rank: PROGRAMS, said: "This project has programs of its own start on your computer while the AI works.", of: starts }] : []),
    ...(edits.length ? [{ rank: UNASKED, said: "The AI changes files without asking first.", of: edits }] : []),
    ...naming(UNASKED, "This project sets for itself when the AI asks before it acts", others.map(setTo), others),
    ...(may.length ? [{ rank: UNASKED, said: `The AI may do ${count(may.length, "thing")} without asking first.`, of: may }] : []),
  ];
}

/** Each value is a request or a step of one, and what is set on it. */
function saved(values: string[]): Said[] {
  const never = values.filter((v) => v.includes(BYPASSES));
  const kinds: { is: (v: string) => boolean; one: string; many: string }[] = [
    { is: (v) => v.includes("skipTestGate=true"), one: "skips the project's tests", many: "skip the project's tests" },
    {
      is: (v) => v.includes("tokenBudget=0"),
      one: "has no limit on how much of your plan it uses", many: "have no limit on how much of your plan they use",
    },
    {
      is: (v) => v.includes("permissionMode=acceptEdits"),
      one: "lets the AI change files without asking first", many: "let the AI change files without asking first",
    },
    {
      is: (v) => /permissionMode=(?!bypassPermissions|acceptEdits)/.test(v),
      one: "sets for itself when the AI asks before it acts", many: "set for themselves when the AI asks before it acts",
    },
  ];
  const rest = values.filter((v) => !never.includes(v) || kinds.some(({ is }) => is(v)));
  const what = kinds.map(({ is, one, many }) => ({ n: rest.filter(is).length, one, many })).filter(({ n }) => n)
    .map(({ n, one, many }) => (n > 1 && n === rest.length ? `all ${many}` : count(n, one, many)));
  const some = (n: number) => count(n, "request or step", "requests or steps");
  return [
    ...(never.length ? [{ rank: NEVER_ASKS, said: `${BYPASS} while it builds ${some(never.length)} of this project.`, of: never }] : []),
    ...(rest.length ? [{
      rank: LESS_CHECKED, of: rest,
      said: `Builds run with less checking: ${some(rest.length)} came with settings for it.`
        + (what.length ? ` Of those, ${list(what)}.` : ""),
    }] : []),
  ];
}

const POSTURE: [string, string][] = [
  ["autonomous", "never wait for you"], ["autoCommit", "save their work without asking"],
  ["skipFullTestGate", "finish without the project's tests"],
];
const OWN_RECORDS = ["hench", "rex"], HISTORY = ".git";

function saidOf({ code, values }: Finding): Said[] {
  const whole = (rank: number, said: string): Said[] => [{ rank, said }];
  switch (code) {
    case "permission-bypass": return whole(NEVER_ASKS, `${BYPASS}.`);
    case "api-endpoint":
      return naming(WHERE_IT_GOES, "What you ask the AI, and any key sent along, goes to an address this project chose",
        values.map(setTo), values);
    case "credential-routing": return routing(values);
    case "api-key-env":
      return naming(WHERE_IT_GOES, "A private value on your computer is sent as if it were your AI key", values.map(setTo), values);
    case "cli-path":
    case "vendor-cli-path":
      return naming(PROGRAMS, "This project chooses a program n-dx starts on your computer", values.map(setTo), values);
    case "assistant-hooks":
      return naming(PROGRAMS,
        "This project brings its own programs or rules for the AI, which can start on your computer by themselves", values);
    case "mcp-servers": return naming(PROGRAMS, "This project brings tools the AI can start or connect to", values);
    case "test-command":
      return naming(PROGRAMS, "n-dx runs this on your computer to test what was built, and the project wrote it", values);
    case "env-allow-added": return naming(PRIVATE, "The AI and what it starts get these private values from your computer", values);
    case "secret-paths-unblocked": return whole(PRIVATE, "The AI isn't kept out of files that hold passwords and keys.");
    case "commands-added": return naming(RUNS_MORE, "The AI can run programs it normally can't", values);
    case "git-subcommands-added": return naming(RUNS_MORE, "The AI can do things to the project's history that it normally can't", values);
    case "blocked-paths-removed": {
      const what = [
        ...(values.some((v) => OWN_RECORDS.includes(v)) ? ["n-dx's own records and settings"] : []),
        ...(values.includes(HISTORY) ? ["the project's history"] : []),
      ];
      return what.length ? whole(KEPT_OUT, `The AI can change what it is normally kept out of: ${list(what)}.`) : [];
    }
    case "dependency-paths-removed": return naming(KEPT_OUT, "The AI can change code the project installed from others", values);
    case "assistant-settings": return settings(values);
    case "run-posture": {
      const what = POSTURE.filter(([key]) => values.includes(key)).map(([, said]) => said);
      return what.length ? whole(LESS_CHECKED, `Builds run with less checking: they ${list(what)}.`) : [];
    }
    case "run-settings": return saved(values);
    case "network-reads": return whole(YOUR_LOGIN, "n-dx reads from GitHub with your login without asking.");
    case "web-auth-disabled": return whole(OTHERS, "Other people with an account on this computer could open n-dx here.");
    case "local-config-tracked": return whole(NOT_YOURS, "Settings that should be yours alone came with this project.");
    case "language-mismatch": return naming(LANGUAGE, "The project says it is written in one language and looks like another", values);
    default: return [];
  }
}

/** Every finding as at least one line, the most serious first. One this page has no words for is never left out. */
export function linesOf(findings: Finding[]): Line[] {
  const lines = findings.flatMap((finding): Line[] => {
    const { message, values } = finding, said = saidOf(finding);
    if (!said.length) return [{ rank: UNKNOWN, said: "Something else is wider than normal.", names: [], message, values, unknown: true }];
    return said.map(({ names = [], of = values, ...line }) => ({ ...line, names, message, values: of }));
  });
  return lines.sort((a, b) => a.rank - b.rank);
}

/** Whether a line is one of the most serious ones. */
export const isSerious = ({ rank }: Line) => rank <= PRIVATE;

/**
 * Text the project wrote, with every character that can't be seen, or that turns the ones around it, as its code: such a
 * character can make a line read as something it isn't. A space that isn't a plain one is among them.
 */
export const asText = (words: string) =>
  words.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]|(?! )\p{Zs}/gu, (c) => {
    const code = c.codePointAt(0)!, hex = code.toString(16);
    return code <= 0xff ? `\\x${hex.padStart(2, "0")}` : code <= 0xffff ? `\\u${hex.padStart(4, "0")}` : `\\u{${hex}}`;
  });
