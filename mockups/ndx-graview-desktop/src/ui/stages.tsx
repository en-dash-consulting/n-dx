import { useState } from "react";
import type { StageName } from "../domain/schema.js";
import { Button, Chip, Icon, type Tone } from "./kit.js";
import { count, nowOf, tally, type Problem, type Req, type Review, type Step } from "./model.js";
import { RexScene, Sign } from "./rex/scene.js";
import type { Act, Sign as SignName, Work } from "./rex/scenes.js";
import { session, useSession } from "./session.js";

/*
 * THE FIVE STAGES EVERY STEP GOES THROUGH. They are the real ones a task goes
 * through under `ndx work`, in its order, said in plain words. Review holds
 * four of them: the three reviewers, the fix, the check of the fix and the
 * second opinion.
 */
interface Part { id: SignName; name: string; of: StageName[]; icon: string; soon: string }
export const PARTS: Part[] = [
  { id: "look", name: "Look", of: ["looking"], icon: "look", soon: "Reads what this step touches before it changes anything." },
  { id: "build", name: "Build", of: ["building"], icon: "building", soon: "Writes the change on its own copy of your project." },
  { id: "review", name: "Review", of: ["reviewing", "fixing", "checking", "second opinion"], icon: "team", soon: "Three reviewers who had no part in building it read the change, each on their own. What is real gets fixed." },
  { id: "test", name: "Test", of: ["testing"], icon: "check", soon: "Runs every automatic test. It goes on only if they all pass." },
  { id: "save", name: "Save", of: ["saving"], icon: "save", soon: "Saves this step as its own change, then starts the next one." },
];
const partOf = (s: Step) => Math.max(0, PARTS.findIndex((p) => p.of.includes(s.stage ?? "looking")));
const ACT: Record<StageName, Act> = { looking: "look", building: "build", reviewing: "drill", fixing: "fix", checking: "check", "second opinion": "second", testing: "test", saving: "save" };
const problemsOf = (s: Step) => s.reviews.flatMap((v) => v.problems);

/** The scene for a step, from its records: how much is built, who is done reading, what they found and how many tests pass. */
export function workOf(r: Req, s: Step | undefined): Work {
  const lines = (x: StageName) => s?.log.filter((l) => l.stage === x) ?? [], first = s?.reviews.filter((v) => v.reads === "the change") ?? [];
  const passed = /^(\d+) of (\d+)/.exec(lines("testing").at(-1)?.said ?? "");
  return {
    act: r.standing === "paused" ? "asleep" : r.standing === "queued" ? "waiting" : r.standing === "trying" || r.standing === "kept" ? "ready" : s?.undone && s.stage === "checking" ? "undone" : ACT[s?.stage ?? "looking"],
    laid: s?.stage === "looking" ? 0 : s?.stage === "building" ? Math.min(26, 3 + lines("building").length * 5) : 27,
    // Until all are back, only how many are done is known, not which: so they fill from the left.
    drills: first.some((v) => v.state === "reading") ? first.map((_, i) => ({ done: i < first.filter((v) => v.state !== "reading").length })) : first.map((v) => ({ done: v.state === "finished", failed: v.state === "failed" })),
    problems: first.flatMap((v, by) => v.problems.map((p) => ({ id: p.id, by, state: p.state }))),
    lamps: passed ? Math.round((Number(passed[1]) / Number(passed[2])) * 12) : 0,
  };
}
/** The headline over the scene. */
function saying(r: Req, s: Step): string {
  if (r.standing === "paused") return "Paused, with nothing lost";
  if (r.standing === "queued") return "Waiting for a free slot";
  if (s.state === "done") return "This step is saved";
  switch (s.stage) {
    case "building": return "Building it, piece by piece";
    case "reviewing": return s.reviews.some((v) => v.state === "reading") ? "Three reviewers are drilling in" : problemsOf(s).length ? `They raised ${count(problemsOf(s).length, "possible problem")}` : "They raised nothing";
    case "fixing": return problemsOf(s).some((p) => p.state === "fixing") ? "Working on what they raised" : problemsOf(s).some((p) => p.state === "fixed") ? "Fixed, and tested again" : "Nothing needed fixing";
    case "checking": return s.undone ? "The fix was undone" : "Checking the fix";
    case "second opinion": return "Getting a second opinion";
    case "testing": return "Running every test";
    case "saving": return "Saving this step";
    default: return "Looking before changing anything";
  }
}
/** Under the headline, where the headline has already said what `nowOf` would. */
const next = (s: Step) => (s.undone ? `${s.undone} The step is as it was before the fix, and what was raised is left for you.` : s.stage !== "reviewing" || s.reviews.some((v) => v.state === "reading") ? nowOf(s) : `${s.reviews.some((v) => v.state === "failed") ? `Only ${s.reviews.filter((v) => v.state === "finished").length} of the ${s.reviews.length} reviewers answered. ` : ""}${problemsOf(s).length ? "A fresh session looks at all of them next." : "Nothing to fix, so it goes straight on."}`);
/** One word for lists: "step 2 of 3 · reviewing". */
const WORDS: Partial<Record<StageName, string>> = { checking: "checking the fix", "second opinion": "getting a second opinion" };
const wordOf = (s: Step | undefined) => (s?.undone && s.stage === "checking" ? "fix undone" : s?.stage ? WORDS[s.stage] ?? s.stage : "");
export const stageWord = (r: Req) => wordOf(r.steps.find((s) => s.state === "working"));

export function Watching({ r, seen, live, back }: { r: Req; seen: Step; live: boolean; back: () => void }) {
  const { calm } = useSession(), at = partOf(seen), over = seen.state === "done", resting = r.standing === "paused" || r.standing === "queued";
  const [picked, setPicked] = useState<{ step: string; part: number } | null>(null);
  const open = picked?.step === seen.id ? picked.part : over ? 2 : at, number = r.steps.indexOf(seen) + 1;
  const said = seen.log.filter((l) => l.stage === seen.stage).at(-1)?.said;
  return (
    <section className={`nx-watch ${r.standing}`} aria-label={`Step ${number}: ${seen.label}`}>
      <header>
        <div><span className="nx-eyebrow">Step {number} of {r.steps.length} · {seen.label}</span><h2>{saying(r, seen)}</h2><p aria-live="polite">{r.standing === "queued" ? "Up to three builds run at a time. This one starts when one of them finishes." : r.standing === "paused" ? r.now : over ? `Took ${Math.floor((seen.seconds ?? 60) / 60)}m ${(seen.seconds ?? 60) % 60}s. ${verdict(seen)}` : said ?? next(seen)}</p></div>
        {live ? <button type="button" className="still" aria-pressed={calm} onClick={() => session.set({ calm: !calm })}>{calm ? "Play the picture" : "Hold the picture still"}</button> : <Button small onClick={back}>Back to what is happening now</Button>}
      </header>
      <div className="box"><RexScene work={over && r.standing !== "trying" ? { ...workOf(r, seen), act: "save" } : workOf(r, seen)} live={!calm} /></div>
      <ol className="nx-parts-row">
        {PARTS.map((p, i) => {
          const state = over || i < at ? "done" : i === at && r.standing !== "queued" ? "now" : "next";
          return (
            <li key={p.id} className={state} {...(state === "now" ? { "aria-current": "step" as const } : {})}>
              <button type="button" aria-expanded={open === i} onClick={() => setPicked(i === at && !over ? null : { step: seen.id, part: i })}>
                <Sign sign={p.id} live={state === "now" && !resting && !calm} instead={<Icon name={p.icon} size={26} />} />
                <span><b>{p.name}</b><small>{state === "done" ? "done" : state === "now" ? (r.standing === "paused" ? "paused" : "now") : "to come"}</small></span>
              </button>
            </li>
          );
        })}
      </ol>
      <Told part={PARTS[open]!} s={seen} reached={r.standing !== "queued" && (over || open <= at)} now={!over && open === at} />
    </section>
  );
}
/** What the reviews of one step came to. */
function verdict(s: Step) {
  const found = problemsOf(s);
  return !s.reviews.length ? "" : !found.length ? "The reviewers raised nothing." : `${count(found.length, "possible problem")} raised in review: ${tally(found)}.`;
}

/** What happened in one stage, in the words written down as it happened. */
function Told({ part, s, reached, now }: { part: Part; s: Step; reached: boolean; now: boolean }) {
  const lines = s.log.filter((l) => part.of.includes(l.stage));
  return (
    <div className="nx-told">
      <h3>{part.name}</h3><p className="nx-dim">{part.soon}</p>
      {!reached ? null : part.id === "review" ? <Reviews s={s} now={now} /> : lines.length ? <ul className="log">{lines.map((l) => <li key={l.at + l.said}><time>{l.at.slice(0, 5)}</time>{l.said}</li>)}</ul> : null}
    </div>
  );
}
const ENDS: Record<Problem["state"], [string, Tone]> = { open: ["raised", "ask"], fixing: ["being looked at", "ask"], fixed: ["fixed", "go"], later: ["left for you", "ask"], "not a problem": ["not a problem", ""] };
function Reviews({ s, now }: { s: Step; now: boolean }) {
  const first = s.reviews.filter((v) => v.reads === "the change"), rest = s.reviews.filter((v) => v.reads !== "the change"), back = first.filter((v) => v.state !== "reading").length, all = first.length > 0 && back === first.length, found = first.flatMap((v) => v.problems.map((p) => ({ p, by: v.label })));
  const says = (v: Review) => (v.state === "failed" ? "never answered, so it does not count" : v.problems.length ? `raised ${count(v.problems.length, "possible problem")}` : "raised nothing");
  return (
    <>
      <ul className="reviewers">{!all ? (first.length ? <li className="reading"><i aria-hidden="true" /><span><b>{first.length} reviewers, side by side</b><small>{back} of {first.length} done</small></span></li> : null) : first.map((v) => <li key={v.id} className={v.state}><i aria-hidden="true" /><span><b>{v.label}</b><small>{says(v)}{v.seconds ? ` · ${v.seconds}s` : ""}</small></span></li>)}</ul>
      {found.length ? <ul className="problems">{found.map(({ p, by }) => { const [word, tone] = ENDS[p.state]; return <li key={p.id} className={p.state.replaceAll(" ", "-")}><span><b>{p.label}</b><small>{p.where} · {by}{p.why ? ` · ${p.why}` : ""}</small></span><Chip tone={tone}>{word}</Chip></li>; })}</ul> : now && !all ? <p className="nx-dim">What they raise is shown once all three are done. None of them sees what the others say.</p> : null}
      {rest.length ? <ul className="reviewers">{rest.map((v) => <li key={v.id} className={v.reads === "the fix" && s.undone ? "failed" : v.state}><i aria-hidden="true" /><span><b>{v.reads === "the fix" ? v.label : `${v.label}, from ${v.by}`}</b><small>{v.state === "reading" ? (v.reads === "the fix" ? "reading only what the fix changed" : "reading all of it now") : v.reads === "the fix" ? (s.undone ? "the fix did not hold" : "the fix holds") : v.problems.length ? `raised ${count(v.problems.length, "possible problem")}` : "raised nothing"}</small></span></li>)}</ul> : null}
    </>
  );
}

/** The steps beside the scene: what is being built, and how far it is. */
export function Plan({ r, seen, onSee }: { r: Req; seen: string; onSee: (id: string) => void }) {
  return (
    <ol className="nx-plan">
      {r.steps.map((s, i) => {
        const words = s.state === "done" ? (problemsOf(s).some((p) => p.state === "fixed") ? `saved · ${count(problemsOf(s).filter((p) => p.state === "fixed").length, "problem")} fixed` : "saved") : s.state === "working" ? (r.standing === "paused" ? "paused here" : wordOf(s)) : r.standing === "queued" ? (i ? "to come" : "first, once a slot is free") : i === r.at ? "up next" : "to come";
        const inner = <><i>{s.state === "done" ? <Icon name="check" size={14} /> : i + 1}</i><span><b>{s.label}</b><small>{words}</small></span></>;
        return <li key={s.id} className={s.state} {...(s.state === "working" ? { "aria-current": "step" as const } : {})}>{s.state === "next" ? <div>{inner}</div> : <button type="button" aria-pressed={seen === s.id} onClick={() => onSee(s.id)}>{inner}</button>}</li>;
      })}
    </ol>
  );
}
