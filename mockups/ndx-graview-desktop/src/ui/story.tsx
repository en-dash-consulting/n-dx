import type { ReactNode } from "react";
import { Chip, Facts, Icon, More } from "./kit.js";
import { count, keptBy, leftIn, list, tally, usedOf, type Problem, type Req } from "./model.js";
import { Sign } from "./rex/scene.js";
import type { Sign as SignName } from "./rex/scenes.js";
import { StageIcon } from "./stage-icon.js";

/*
 * HOW A RESULT CAME TOGETHER, as five short sentences in the order they
 * happened: asked, built, reviewed, tested, saved. Each one is said from the
 * records, and a sentence whose records are missing is left out rather than
 * guessed at.
 */
export interface Moment { of: "ask" | SignName; lead: string; rest: string; found?: Problem[]; more?: number }

const MOST = 3;
const lower = (x: string) => (/^[A-Z][a-z]/.test(x) ? x[0]!.toLowerCase() + x.slice(1) : x);
/** "Build the page, add the menu link and send the email." The first few by name, the rest as a number. */
const inOrder = (labels: string[]) => `${list([...labels.slice(0, 4).map((x, i) => (i ? lower(x) : x)), ...(labels.length > 4 ? [`${labels.length - 4} more`] : [])])}.`;
export const seconds = (r: Req) => r.steps.reduce((n, s) => n + (s.seconds ?? 0), 0);
export const about = (s: number) => (s < 90 ? `${s} seconds` : `about ${Math.round(s / 60)} minutes`);
/** When the build began, which is when its save point was taken: "8:52 am". */
export function began(r: Req): string | undefined {
  const [h, m] = r.steps[0]?.log[0]?.at.split(":").map(Number) ?? [];
  return h === undefined || m === undefined ? undefined : `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

export function storyOf(r: Req, saves: number): Moment[] {
  const who = r.source.split(" · ")[0] ?? "You", said: Moment[] = [];
  said.push({ of: "ask", lead: who === "You" ? "You asked for it" : who === "n-dx" ? "n-dx suggested it" : `${who} asked for it`, rest: `“${r.said}”` });

  if (r.steps.length) said.push({ of: "build", lead: `${r.ai.label} built it in ${r.steps.length === 1 ? "one step" : count(r.steps.length, "step")}${r.from && !r.used ? `, on ${r.from}'s computer` : ""}`, rest: inOrder(r.steps.map((s) => s.label)) });

  const all = r.steps.flatMap((s) => s.reviews);
  if (all.length) {
    const found = all.flatMap((v) => v.problems), shown = found.filter((p) => p.state !== "not a problem"), missing = all.filter((v) => v.state === "failed").length, undone = r.steps.filter((s) => s.undone).length;
    const second = all.filter((v) => v.reads === "everything" && v.state === "finished"), theirs = second.flatMap((v) => v.problems).length;
    said.push({
      of: "review", lead: found.length ? `Reviewers raised ${count(found.length, "possible problem")}` : "Reviewers raised nothing",
      rest: [
        !found.length ? "" : shown.length === found.length && shown.every((p) => p.state === "fixed") ? `${["It was", "Both were"][found.length - 1] ?? `All ${found.length} were`} fixed.` : `${tally(found)}.`,
        undone ? `${undone === 1 ? "One fix" : `${undone} fixes`} did not hold, so ${undone === 1 ? "it was" : "they were"} taken back out.` : "",
        missing ? `${count(missing, "review")} never came back.` : "",
        second.length ? `${second[0]!.by ?? "Another AI"} gave a second opinion and raised ${theirs ? `${theirs} of them` : found.length ? "nothing more" : "nothing either"}.` : "",
      ].filter(Boolean).join(" "),
      ...(shown.length ? { found: shown.slice(0, MOST), more: Math.max(0, shown.length - MOST) } : {}),
    });
  }

  const [, passed, of] = /^(\d+) of (\d+)/.exec(r.steps.at(-1)?.log.filter((l) => l.stage === "testing").at(-1)?.said ?? "") ?? [];
  if (passed) said.push({ of: "test", lead: passed === of ? `All ${of} tests passed` : `${passed} of ${of} tests passed`, rest: r.steps.length === 1 ? "They ran before it was saved." : "They ran before each step was saved." });

  else if (r.testedHere) said.push({ of: "test", lead: "Every test passed here", rest: "They ran in a separate copy, with everything you have." });

  const changes = saves === 1 ? "one change" : count(saves, "change");
  if (r.standing === "arrived") said.push({ of: "save", lead: `${r.from} sent it to you`, rest: "It is not part of the project until you add it." });
  else if (r.standing === "kept") said.push({ of: "save", lead: keptBy(r), rest: saves ? `It is saved as ${changes}. Undo still takes ${saves === 1 ? "it" : "them"} back out.` : "Undo still takes it back out." });
  else if (saves) said.push({ of: "save", lead: `It is saved as ${changes}`, rest: `Undo takes ${saves === 1 ? "it" : "them all"} back out.` });
  return said;
}

const FLAT: Record<Moment["of"], string> = { ask: "request", look: "look", build: "building", review: "team", test: "check", save: "save" };
export function Story({ r, saves }: { r: Req; saves: number }) {
  const at = began(r), took = seconds(r), left = leftIn(r).length;
  const facts: [ReactNode, ReactNode][] = r.by || r.from ? [["Built on", `${r.by ?? r.from}'s computer. The ${r.by ? "reviews and times" : "full reviews"} stay there`], ["It used", `${r.by ?? r.from}'s plan${r.used ? `, and ${usedOf(r)} for what you changed` : ", not yours"}`]] : [...(took ? [["Building took", about(took)] as [string, string]] : []), ["It used", usedOf(r)], ["Save point", r.standing === "kept" || !at ? "Taken before it started" : `${at}, before it started`]];
  return (
    <div className="nx-story">
      <ol>{storyOf(r, saves).map((m) => (
        <li key={m.of} className={m.of}>
          {m.of === "ask" ? <span className="nx-sign"><StageIcon kind="ideas" size={52} /></span> : <Sign sign={m.of} live={false} instead={<Icon name={FLAT[m.of]} size={26} />} />}
          <div>
            <p><b>{m.lead}.</b> {m.rest}</p>
            {m.found ? <ul>{m.found.map((p) => <li key={p.id}><span>{p.label}<small>{p.why}</small></span><Chip tone={p.state === "fixed" ? "go" : "ask"}>{p.state === "fixed" ? "fixed" : "left for you"}</Chip></li>)}{m.more ? <li className="more"><small>and {m.more} more in the full record</small></li> : null}</ul> : null}
          </div>
        </li>))}</ol>
      <aside className={left ? "ask" : ""}><Facts rows={facts} /><More to={`/requests/${r.id}`}>Open the full record</More></aside>
    </div>
  );
}
