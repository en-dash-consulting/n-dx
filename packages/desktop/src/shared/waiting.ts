/**
 * What waits for the person in one project, and what to say when that changes.
 * Pure, so every rule is tested without a window.
 *
 * The source is `GET /p/<id>/[w/<key>/]api/app/state` (its shape:
 * packages/web/src/shared/app-contract.ts), read as untrusted JSON.
 * {@link needsOf} is the pages' own "Needs you" list written again
 * (packages/app/src/ui/needs.ts and model.ts), because this package imports no
 * other. `tests/unit/desktop-needs-parity.test.js` gives both the same answers
 * and fails when an entry or its address differs.
 */

import { showsAppPage, type Selection } from "./addresses.js";

const CONTRACT = 1;

interface Rec {
  id: string;
  kind: string;
  label: string;
  [field: string]: unknown;
}

/** One answer, as far as it is read here. */
export interface AppAnswer {
  /** The server's clock. */
  now: string;
  nodes: Rec[];
  edges: { kind: string; from: string; to: string }[];
  /** False when the plan or the builds could not all be read, so what is not in it may still be so. */
  complete: boolean;
  /** False when some builds could not be read, so what is said of a request or an AI may lack what they came to. */
  runsRead: boolean;
}

/** One entry under "Needs you". */
export interface Need {
  /** As the pages name it: `try-<id>`, `ask-<id>`, `stuck-<id>`, an AI's id, or `limit`. */
  id: string;
  /** The request or AI it is about. */
  about: string;
  page: string;
}

/** One notification. `page` is the new page it opens, from the app's own root. */
export interface Notice {
  kind: "ready" | "trouble" | "signed-out";
  about: string;
  title: string;
  body: string;
  page: string;
  /** The build it tells of had ended by then, in milliseconds. Left out when the records don't date it. */
  endedBy?: number;
}

/** What is remembered of a project between two answers. Never written to disk. */
export interface Known {
  /** The last complete answer, which the next one is compared with. Null until there is one. */
  last: { requests: ReadonlyMap<string, RequestFacts>; ais: ReadonlyMap<string, string> } | null;
  needs: Need[];
}

interface RequestFacts {
  ready: boolean;
  trouble: boolean;
  /** Its builds that were over, by id. */
  over: ReadonlySet<string>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/** The answer, or null when it is not one this app can read. */
export function parseAppAnswer(body: unknown): AppAnswer | null {
  if (!isRecord(body) || body.contract !== CONTRACT || !Array.isArray(body.nodes) || !Array.isArray(body.edges)) return null;
  const nodes = body.nodes.filter((n): n is Rec => isRecord(n) && isText(n.id) && isText(n.kind) && typeof n.label === "string");
  const edges = body.edges.filter((e): e is AppAnswer["edges"][number] => isRecord(e) && isText(e.kind) && isText(e.from) && isText(e.to));
  const gaps = Array.isArray(body.gaps) ? body.gaps : [];
  const runsRead = !gaps.some((gap) => isRecord(gap) && gap.about === "runs");
  return {
    now: typeof body.now === "string" ? body.now : "",
    nodes,
    edges,
    complete: runsRead && !gaps.some((gap) => isRecord(gap) && gap.about === "plan"),
    runsRead,
  };
}

// ── Needs you ─────────────────────────────────────────────────────────────

/** "parked": agreed on, and n-dx won't start it on its own. */
type Standing = "sort" | "question" | "shape" | "ready" | "parked" | "held" | "waiting" | "building" | "paused" | "queued" | "trying" | "kept" | "out";
interface Req {
  rec: Rec;
  standing: Standing;
  ai: Rec | undefined;
  /** Newest first. */
  runs: Rec[];
}

const IN_FLIGHT: ReadonlySet<Standing> = new Set(["building", "paused", "queued"]);
const PENDING: ReadonlySet<Standing> = new Set(["sort", "question", "shape", "ready", "parked", "held", "waiting"]);

/** Something went wrong with it. A build on another computer has a sentence about that, and nothing wrong with it. */
const isWrong = (request: Rec): boolean => Boolean(request.trouble) && !request.elsewhere;

/** The page where a request is settled: the app's `pathOf`, with the id encoded. */
function pageOf(request: Rec, standing: Standing): string {
  const id = encodeURIComponent(request.id);
  if (standing === "question") return `/ask/${id}`;
  if (standing === "trying" || standing === "kept") return `/result/${id}`;
  if (IN_FLIGHT.has(standing) || (request.trouble && standing !== "out")) return `/building/${id}`;
  return `/requests/${id}`;
}

/** The records at the other end of a record's links of one kind. */
type Links = (id: string, kind: string) => Rec[];

function linksOf({ nodes, edges }: AppAnswer, end: "from" | "to"): Links {
  const other = end === "from" ? "to" : "from";
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const found = new Map<string, Rec[]>();
  for (const edge of edges) {
    const node = byId.get(edge[other]);
    if (!node) continue;
    const key = `${edge.kind}\u0000${edge[end]}`;
    const list = found.get(key);
    if (list) list.push(node);
    else found.set(key, [node]);
  }
  return (id, kind) => found.get(`${kind}\u0000${id}`) ?? [];
}

function readAnswer(answer: AppAnswer): { requests: Req[]; ais: Rec[]; builder: Rec | undefined } {
  const { nodes } = answer;
  const out = linksOf(answer, "from");
  const into = linksOf(answer, "to");
  const project = nodes.find((n) => n.kind === "project");
  const builder = project && out(project.id, "builds-with")[0];
  const sorted = nodes.some((n) => n.kind === "part" && !n.leftOut);
  const startOf = (run: Rec) => (typeof run.startedAt === "string" ? run.startedAt : "");

  const requests = nodes.filter((n) => n.kind === "request").map((rec): Req => {
    const runs = [...into(rec.id, "run-of")].sort((a, b) => startOf(b).localeCompare(startOf(a)));
    const run = runs[0];
    // A build whose AI isn't recorded waits for none: it may be another one than the project's.
    const ai = run ? out(run.id, "run-by")[0] : builder;
    return { rec, ai, runs, standing: standingOf(rec, run, ai, out, sorted) };
  });
  return { requests, builder, ais: nodes.filter((n) => n.kind === "assistant" && n.state !== "not here") };
}

/** `sorted`: the project has parts to put a request in. */
function standingOf(rec: Rec, run: Rec | undefined, ai: Rec | undefined, out: Links, sorted: boolean): Standing {
  const { stage } = rec;
  if (stage === "building") {
    if (rec.elsewhere) return "building";
    if (run && !run.failed && run.state === "waiting") return "queued";
    return ai && ai.state !== "connected" ? "paused" : "building";
  }
  if (stage === "trying" || stage === "kept" || stage === "out") return stage;
  if (rec.question) return "question";
  const placed = out(rec.id, "about").length > 0 || !sorted;
  if (stage === "idea") return placed ? "shape" : "sort";
  if (out(rec.id, "after").some((r) => r.stage !== "kept")) return "waiting";
  if (rec.holder) return "held";
  if (rec.held === "no part" && sorted) return "sort";
  // The plan still has a turn for one that failed too often, but it isn't started again.
  return rec.turn && !rec.stuck ? "ready" : "parked";
}

/** The whole plan is used, by a figure that is about the week `now` is in. */
function isUsedUp({ used, usedAt, resets }: Rec, now: string): boolean {
  if (typeof used !== "number" || typeof usedAt !== "string" || typeof resets !== "string") return false;
  return Date.parse(resets) > Date.parse(now) && used >= 1;
}

/** What the pages list under "Needs you" for this answer. The order is not theirs. */
export function needsOf(answer: AppAnswer): Need[] {
  const { requests, ais, builder } = readAnswer(answer);
  const inFlight = requests.filter((r) => IN_FLIGHT.has(r.standing));
  const pending = requests.filter((r) => PENDING.has(r.standing));
  const need = (id: string, { rec, standing }: Req): Need => ({ id: `${id}-${rec.id}`, about: rec.id, page: pageOf(rec, standing) });

  const holdsUp = (ai: Rec) => inFlight.some((r) => r.ai?.id === ai.id && r.standing !== "building");
  const needs = ais
    .filter((ai) => ai.state === "signed out" || (ai.state !== "connected" && holdsUp(ai)))
    .map((ai): Need => ({ id: ai.id, about: ai.id, page: "/usage" }));
  const hasWork = inFlight.length > 0 || pending.some((r) => r.standing === "ready");
  if (hasWork && builder?.state === "connected" && isUsedUp(builder, answer.now)) needs.push({ id: "limit", about: builder.id, page: "/usage" });
  return [
    ...needs,
    ...requests.filter((r) => r.standing === "trying").map((r) => need("try", r)),
    ...pending.filter((r) => r.standing === "question").map((r) => need("ask", r)),
    ...[...inFlight, ...pending].filter((r) => isWrong(r.rec) && r.standing !== "question").map((r) => need("stuck", r)),
  ];
}

// ── What is said ──────────────────────────────────────────────────────────

const LONGEST_NAME = 80;
const LONGEST_BODY = 200;

/** Text from a project as one line of plain text, cut at a word when it is very long. */
function short(text: string, most: number): string {
  // \p{Cc} and \p{Bidi_Control}: marks that could break the line or make it read as another.
  const letters = [...text.replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu, " ").trim()];
  if (letters.length <= most) return letters.join("");
  const cut = letters.slice(0, most).join("");
  const word = cut.lastIndexOf(" ");
  return `${(word > most / 2 ? cut.slice(0, word) : cut).replace(/[\s,;:.]+$/, "")}…`;
}

const sentence = (text: string): string => (!text || /[.!?…]["”’)]*$/.test(text) ? text : `${text}.`);

const isOver = (run: Rec): boolean => run.state === "finished";

/** By when a build had ended. Its length is rounded to a second, so it may have ended half a one later than that says. */
function endOf(run: Rec): number {
  const { startedAt, seconds } = run;
  return isOver(run) && typeof startedAt === "string" && typeof seconds === "number" ? Date.parse(startedAt) + seconds * 1000 + 500 : NaN;
}

/**
 * By when what is new about a request had happened: the last end among the
 * builds that were not over at the last look. Nothing when there are none, as
 * an older build doesn't date it, or when one of them has no end on record.
 */
function datedBy(runs: readonly Rec[], over: ReadonlySet<string> | undefined): { endedBy?: number } {
  const since = runs.filter((run) => !over?.has(run.id));
  const endedBy = Math.max(...since.map(endOf));
  return Number.isFinite(endedBy) ? { endedBy } : {};
}

/**
 * What a new answer comes to, given what was known of the project (null for
 * its first answer).
 *
 * The first complete answer is what was already waiting, so it raises nothing.
 * An incomplete one raises nothing either, and the next complete answer is
 * still compared with the last complete one. What an incomplete answer leaves
 * out stays counted, and so does what may only be gone because the builds could
 * not be read.
 */
export function takeAnswer(before: Known | null, answer: AppAnswer): { known: Known; notices: Notice[] } {
  const needs = needsOf(answer);
  const last = before?.last ?? null;
  if (!answer.complete) {
    const here = new Map(answer.nodes.map((n) => [n.id, n]));
    const counted = new Set(needs.map((need) => need.about));
    const missing = (before?.needs ?? []).filter((need) => {
      const node = here.get(need.about);
      if (!node) return true;
      // A question, and that a request was called off, are in the plan. The rest is told by the builds:
      // without them a result to try can even read as kept.
      return !answer.runsRead && !counted.has(need.about) && !need.id.startsWith("ask-") && node.stage !== "out";
    });
    return { known: { last, needs: [...needs, ...missing] }, notices: [] };
  }

  const notices: Notice[] = [];
  const requests = new Map<string, RequestFacts>();
  for (const { rec, standing, runs } of readAnswer(answer).requests) {
    const facts: RequestFacts = {
      ready: standing === "trying" && !rec.trouble,
      trouble: isWrong(rec),
      over: new Set(runs.filter(isOver).map((run) => run.id)),
    };
    requests.set(rec.id, facts);
    if (!last || rec.elsewhere) continue;
    const was = last.requests.get(rec.id);
    const about = { about: rec.id, page: pageOf(rec, standing), ...datedBy(runs, was?.over) };
    const name = short(rec.label, LONGEST_NAME);
    if (facts.ready && !was?.ready) notices.push({ ...about, kind: "ready", title: `${name} is ready to try`, body: "Try it, then keep it or undo it." });
    if (facts.trouble && !was?.trouble) notices.push({ ...about, kind: "trouble", title: name, body: sentence(short(String(rec.trouble), LONGEST_BODY)) });
  }

  // An AI can be missing because nobody has looked for it yet, so what was known of it stays.
  const ais = new Map(last?.ais);
  for (const ai of answer.nodes) {
    if (ai.kind !== "assistant" || typeof ai.state !== "string") continue;
    const was = ais.get(ai.id);
    ais.set(ai.id, ai.state);
    // One that is heard of for the first time did not become signed out just now.
    if (was === undefined || was === "signed out" || ai.state !== "signed out") continue;
    const title = `${short(ai.label, LONGEST_NAME)} was signed out`;
    notices.push({ kind: "signed-out", about: ai.id, title, body: "Builds that use it wait until it is signed in again.", page: "/usage" });
  }
  return { known: { last: { requests, ais }, needs }, notices };
}

/** What the person has in front of them, when something comes up. */
export interface InFront {
  /** "Notifications" in the View menu. */
  notifications: boolean;
  /** When they were turned on, in milliseconds; 0 when they were on from the start. */
  since: number;
  focused: boolean;
  /** The address of the new page that can be seen, or null while the window shows anything else or the page is covered. */
  url: string | null;
  origin: string;
}

/**
 * Whether to notify: not when that is off, not about what had happened before
 * it was turned on, and not about the very page the person is looking at. What
 * has no date is said: twice is better than never.
 */
export function mayRaise(at: Selection, { page, endedBy }: Pick<Notice, "page" | "endedBy">, { notifications, since, focused, url, origin }: InFront): boolean {
  if (!notifications || (endedBy !== undefined && endedBy < since)) return false;
  return !(focused && url !== null && showsAppPage(url, origin, at, page));
}
