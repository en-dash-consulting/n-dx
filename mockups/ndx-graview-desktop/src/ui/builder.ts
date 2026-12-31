import { FIX_TESTED, NOTHING_CHANGED, SAVED, testLines, workFor } from "../data/building.js";
import type { StageName } from "../domain/schema.js";
import { act, CLAUDE, read, type Ctx, type Req, type ShopWords } from "./model.js";
import { session } from "./session.js";

/*
 * THE BUILDER, PRETENDED. It takes the same acts the real one would — a stage
 * started, a reviewer done, a problem settled, a step saved — as the
 * assistant, through the store, so the pages are watching a build and not
 * playing an animation. Only builds started in this window move; the
 * sample's own stands still until it is played.
 */
/** `?pace=4` plays builds four times as fast. */
export const PACE = typeof location === "undefined" ? 1 : Number(new URLSearchParams(location.search).get("pace")) || 1;
const live = new Map<string, number>();
let said = 0;
const clock = () => { said += 9; const s = 9 * 3600 + 42 * 60 + said; return [s / 3600, (s / 60) % 60, s % 60].map((n) => String(Math.floor(n)).padStart(2, "0")).join(":"); };

/** One thing the builder does next, or false when it is still busy with the last. `beat` is how long it has been. */
export function advance(store: Ctx["store"], shop: ShopWords, r: Req, beat: number): boolean {
  const at = r.steps.findIndex((s) => s.state === "working"), step = r.steps[at];
  if (!step) return false;
  const w = workFor(step.id, at), stage = step.stage ?? "looking", other = shop.assistants.find((a) => a.id !== r.ai.id && a["state"] === "connected");
  const lines = step.log.filter((l) => l.stage === stage).length, reading = step.reviews.filter((v) => v.state === "reading"), problems = step.reviews.flatMap((v) => v.problems);
  const does = (name: string, args: Record<string, unknown>) => act(store, name, args, CLAUDE);
  const say = (line: string) => does("note-progress", { id: step.id, line: `${clock()} ${stage}: ${line}` });
  const go = (to: StageName, by = r.ai.id) => does("start-stage", { id: step.id, stage: to, by });
  const after = () => (other ? go("second opinion", other.id) : go("testing"));
  const done = (seconds: number) => does("finish-review", { id: (reading.find((v) => v.label === "Reviewer 2") ?? reading.at(-1)!).id, seconds });
  switch (stage) {
    case "looking": return w.look[lines] ? say(w.look[lines]!) : go("building");
    case "building": return w.build[lines] ? say(w.build[lines]!) : go("reviewing");
    case "reviewing":
      if (reading.length) {
        if (beat < 2) return false;
        // Nobody's findings are written down until the last one is done, and then all of them are, at once.
        if (reading.length === 1) w.found.forEach((f, n) => f.forEach((p) => does("raise-problem", { id: step.reviews[n]!.id, label: p.label, where: p.where })));
        return done(48 + reading.length * 7);
      }
      return beat >= 3 && (problems.length ? go("fixing") : after());
    case "fixing":
      if (problems.some((p) => p.state === "fixing")) { if (beat < 4) return false; step.reviews.forEach((v, n) => v.problems.forEach((p, k) => does("settle-problem", { id: p.id, state: w.found[n]?.[k]?.ends ?? "fixed", ...(w.found[n]?.[k] ? { why: w.found[n]![k]!.why } : {}) }))); return true; }
      if (!lines) return say(problems.some((p) => p.state === "fixed") ? FIX_TESTED : NOTHING_CHANGED);
      return beat >= 2 && (problems.some((p) => p.state === "fixed") ? go("checking") : after());
    case "checking": return reading.length ? beat >= 3 && done(0) : beat >= 2 && after();
    case "second opinion": return reading.length ? beat >= 3 && done(31) : beat >= 2 && go("testing");
    case "testing": return testLines(w)[lines] ? say(testLines(w)[lines]!) : beat >= 2 && go("saving");
    case "saving": return lines ? beat >= 2 && does("finish-step", { id: r.id, seconds: 188 + step.id.length }) : say(SAVED);
  }
}

export const watch = (id: string) => void live.set(id, 0);
export const watching = (id: string) => live.has(id);
/** The builder's own way to the store. A page's store acts as the person looking, who may not report progress. */
let own: Ctx["store"] | undefined;
/** Says so when a build is finished. */
const told = (id: string) => {
  const at = read(own as never).request(id)?.standing, done = at === "trying" || at === "arrived";
  if (done) session.notice(`${at === "arrived" ? "sent" : "try"}-${id}`);
  return done;
};
export function startBuilder(store: Ctx["store"]) {
  own = store;
  setInterval(() => {
    for (const [id, beat] of [...live]) {
      const shop = read(store as never), r = shop.request(id);
      if (!r || !["building", "queued", "paused"].includes(r.standing)) { live.delete(id); continue; }
      if (r.standing !== "building") continue;
      live.set(id, advance(store, shop, r, beat) ? 1 : beat + 1);
      if (told(id)) live.delete(id);
    }
  }, 900 / PACE);
}
/** The rest of a build at once, by the same acts. */
export function finishBuild(id: string) {
  const store = own;
  live.delete(id);
  if (!store) return;
  for (let i = 0; i < 400; i += 1) { const shop = read(store as never), r = shop.request(id); if (r?.standing !== "building") break; advance(store, shop, r, 99); }
  told(id);
}
