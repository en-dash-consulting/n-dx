import { problemsOf, tally } from "./build.js";
import { Icon, type IconName } from "./icon.js";
import type { Req } from "./model.js";
import { Sign } from "./rex/scene.js";
import type { Sign as SignName } from "./rex/signs.js";
import { StageIcon } from "./stage-icon.js";
import { brief, count, lasted, list, whereItIs } from "./words.js";

/*
 * HOW A BUILD CAME TOGETHER, in a few sentences in the order they happened:
 * asked, built, reviewed, tested, saved. Each is said from the records, and
 * one whose records are missing is left out and not guessed at.
 */
export interface Moment { of: "ask" | SignName; lead: string; rest: string }

/** How many steps are named before the rest are a number. */
const NAMED = 4;
const names = (labels: string[]) => {
  const rest = labels.length - NAMED;
  return `${list([...labels.slice(0, NAMED).map((x) => `“${x}”`), ...(rest > 0 ? [`${rest} more`] : [])])}.`;
};

function built(r: Req): Moment | undefined {
  const steps = r.steps.filter((s) => s.state === "done"), ai = r.runs[0]?.ai;
  // Two AIs can have worked on it, and a build doesn't always say which one it had.
  const who = r.runs.every((run) => run.ai && run.ai.id === ai?.id) ? ai?.label : undefined;
  if (!steps.length) return undefined;
  const times = r.runs.map((run) => run.seconds), sum = times.reduce<number>((n, t) => n + (t ?? 0), 0);
  // The time of some of its builds would read as the time of all of them.
  const took = times.length && times.every((t) => t !== undefined)
    ? ` It took ${lasted(sum)}${times.length > 1 ? `, over ${times.length} builds` : ""}.` : "";
  const how = steps.length === 1 ? "one step" : count(steps.length, "step");
  const lead = who ? `${who} built it in ${how}` : `It was built in ${how}`;
  return { of: "build", lead, rest: `${names(steps.map((s) => s.label))}${took}` };
}

function reviewed(r: Req): Moment | undefined {
  const all = r.steps.flatMap((s) => s.reviews), quick = all.filter((v) => v.reads !== "everything");
  if (!all.length) return undefined;
  const problems = r.steps.flatMap(problemsOf), silent = all.filter((v) => v.state === "failed").length;
  const answered = quick.some((v) => v.state === "finished"), undone = r.steps.filter((s) => s.undone).length;
  const second = all.some((v) => v.reads === "everything" && v.state === "finished");
  const lead = problems.length ? `Reviewers raised ${count(problems.length, "problem")}`
    : answered ? "Reviewers raised nothing" : second ? "It got a second opinion" : "No reviewer answered";
  return {
    of: "review", lead,
    rest: [
      problems.length ? `${tally(problems, false)}.` : "",
      undone ? (undone === 1 ? "One fix was undone." : `${undone} fixes were undone.`) : "",
      silent && (answered || second) ? `${count(silent, "reviewer")} never answered.` : "",
      second && quick.length && (problems.length || answered) ? "It got a second opinion too." : "",
    ].filter(Boolean).join(" "),
  };
}

function tested(r: Req): Moment | undefined {
  const some = r.steps.filter((s) => s.stages?.includes("testing")).length, all = r.steps.length;
  if (!some) return undefined;
  return { of: "test", lead: "It was tested", rest: all === 1 ? "" : some === all ? "In every step." : `In ${some} of its ${all} steps.` };
}

export function storyOf(r: Req): Moment[] {
  const saves = r.runs.reduce((n, run) => n + run.saves.length, 0), where = whereItIs(r);
  return [
    r.said ? { of: "ask" as const, lead: "It was asked for", rest: `“${brief(r.said)}”` } : undefined,
    built(r), reviewed(r), tested(r),
    saves ? { of: "save" as const, lead: `It is saved as ${saves === 1 ? "one change" : count(saves, "change")}`, rest: where } : undefined,
  ].filter((m) => m !== undefined);
}

const FLAT: Partial<Record<Moment["of"], IconName>> = { build: "building", review: "people", test: "check", save: "flag" };
export const Story = ({ r }: { r: Req }) => (
  <ol className="nx-story">
    {storyOf(r).map((m) => (
      <li key={m.of} data-moment={m.of}>
        {m.of === "ask"
          ? <span className="nx-sign"><StageIcon kind="ideas" size={52} /></span>
          : <Sign sign={m.of} live={false} instead={<Icon name={FLAT[m.of] ?? "check"} size={26} />} />}
        <p><b>{m.lead}.</b> {m.rest}</p>
      </li>
    ))}
  </ol>
);
