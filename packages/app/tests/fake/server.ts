import { createMemoryAdapter, defineApp } from "@graview/core";
import { openStore } from "@graview/ship/browser";
import { APP_ACT_PATH, APP_STATE_PATH } from "../../src/contract.js";
import type { ActReply, AppActName, AppActs, AppState, TryIt } from "../../src/contract.js";
import { acts } from "../../src/domain/acts.js";
import { app } from "../../src/domain/app.js";
import { fixture } from "../../src/source/fixture.js";
import { HUB_PROJECTS_PATH, HUB_QUEUE_PATH } from "../../src/source/hub.js";
import { YOU } from "../../src/source/store.js";
import { insteadOf } from "./asking.js";
import { fakeTrust } from "./trust.js";

/*
 * A PROJECT'S SERVER WITH NO PROJECT BEHIND IT, for the tests and `pnpm dev`.
 * It answers the contract's two addresses as the real one does: a state with
 * an ETag, a 304 while nothing changed, and a reply to every act. What the
 * project may do is in trust.ts. The hub's two
 * addresses are answered too, as a project's own server does unless `hub` is set.
 */

const policy = { roles: ["owner"], grants: [{ roles: ["owner"], mutations: "*" as const }] };
const acting = defineApp({ ...app, mutations: acts, policy });

/** What the records are after an act, or why it was refused. */
export async function actOn<Name extends AppActName>(state: AppState, name: Name, args: AppActs[Name]): Promise<AppState | string> {
  if (!acts.some((a) => a.name === name)) return "This practice project can't do that.";
  const { store } = await openStore({
    app: acting, adapter: createMemoryAdapter(), fresh: true, seed: { nodes: state.nodes, edges: state.edges } as never,
    storeOptions: { principal: YOU, policy, now: () => state.now },
  });
  try {
    store.apply({ name, args: args as Record<string, unknown> }, { author: YOU });
  } catch (refused) {
    if (refused instanceof Error && refused.name === "ActRefusal") return refused.message;
    throw refused;
  }
  return inLine({
    ...state,
    nodes: [...store.graph.allNodes()] as unknown as AppState["nodes"],
    edges: [...store.graph.allEdges()] as AppState["edges"],
  });
}

/** Gives what can be started its turn, in the plan's order. A project's own server reads the turns from its plan. */
function inLine(state: AppState): AppState {
  const stageOf = new Map(state.nodes.map((n) => [n.id, n["stage"]]));
  const waits = (id: string) => state.edges.some((e) => e.kind === "after" && e.from === id && stageOf.get(e.to) !== "kept");
  const sorted = state.nodes.some((n) => n.kind === "part" && !n["leftOut"]);
  const isLoose = (id: string) => sorted && !state.edges.some((e) => e.kind === "about" && e.from === id);
  // "no part" may be this server's own word from the last answer, so it is worked out anew.
  const isFree = (n: AppState["nodes"][number]) => n["stage"] === "ready" && (!n["held"] || n["held"] === "no part") && !waits(n.id);
  const line = state.nodes.filter((n) => n.kind === "request" && isFree(n) && !isLoose(n.id))
    .sort((a, b) => Number(a["order"] ?? 0) - Number(b["order"] ?? 0)).map((n) => n.id);
  return {
    ...state,
    nodes: state.nodes.map((n) => {
      if (n.kind !== "request") return n;
      const { turn: _, ...rest } = n, at = line.indexOf(n.id);
      // Once somebody started it, nothing holds it.
      if (n["stage"] === "building" || isFree(n)) delete rest["held"];
      if (isFree(n) && isLoose(n.id)) rest["held"] = "no part";
      return at < 0 ? rest : { ...rest, turn: at + 1 };
    }),
  };
}

/** What a hub answers, as packages/web/src/hub/routes.ts does: its projects, and what waits in its queue. */
export interface FakeHub {
  projects: { id: string; name: string; status: { state: string } }[];
  entries: { projectId: string }[];
}

export interface Asked { method: string; path: string; tag: string | null; body?: unknown }

function hubReply(path: string, hub: FakeHub | undefined): Response {
  if (path === HUB_PROJECTS_PATH) return Response.json(hub ? { projects: hub.projects } : { hub: false });
  return hub ? Response.json({ entries: hub.entries }) : new Response("", { status: 404 });
}

export function fakeServer(first: AppState = fixture) {
  let state = first, version = 1;
  /** Its app was started, and whether an answer has said so. */
  let starting: "pressed" | "told" | undefined;
  const asked: Asked[] = [];
  const server = {
    /** Set when there is a hub in front of the project. */
    hub: undefined as FakeHub | undefined,
    /** What the project may do, and what of that was allowed. */
    trust: fakeTrust(),
    /** Every request about the project, oldest first. */
    asked,
    /** Set while it answers nothing. */
    down: false,
    /** Replies to give in place of doing the act. */
    replies: {} as Partial<Record<AppActName, ActReply>>,
    /** Waited for before every answer, so a test can hold one back. */
    before: async (_asked: Asked): Promise<void> => undefined,
    /** Changes what it answers from now on. */
    change(patch: Partial<AppState>) {
      state = { ...state, ...patch };
      version += 1;
    },
    /** Has the project's own app in this state, with the one act that is possible then. */
    app(tryIt: TryIt) {
      const up = tryIt.state === "starting" || tryIt.state === "running";
      const can = state.can.filter((name) => name !== "try-it" && name !== "stop-trying");
      const nodes = state.nodes.map((n) => (n.kind === "project" ? { ...n, tryIt } : n));
      server.change({ nodes, can: [...can, up ? "stop-trying" : "try-it"] });
    },
    /** Answers everything as it did at the start. */
    reset() {
      starting = undefined;
      server.change(first);
      server.down = false;
      server.before = async () => undefined;
      server.replies = {};
      server.trust.reset();
    },
    fetch: (async (input, init): Promise<Response> => {
      const path = String(input), headers = new Headers(init?.headers), method = init?.method ?? "GET";
      const body = init?.body ? { body: JSON.parse(String(init.body)) as unknown } : {};
      if (path === HUB_PROJECTS_PATH || path === HUB_QUEUE_PATH) {
        if (server.down) throw new TypeError("Failed to fetch");
        return hubReply(path, server.hub);
      }
      const one: Asked = { method, path, tag: headers.get("If-None-Match"), ...body };
      asked.push(one);
      await server.before(one);
      if (server.down) throw new TypeError("Failed to fetch");
      const allowing = server.trust.answer(method, path, one.body);
      if (allowing) return allowing;
      if (method === "POST") {
        const name = path.slice(path.indexOf(APP_ACT_PATH) + APP_ACT_PATH.length) as AppActName;
        const said = server.replies[name] ?? await reply(name, one.body as never);
        return Response.json(said, { status: !said.ok && said.needs === "changed-since" ? 409 : 200 });
      }
      if (!path.endsWith(APP_STATE_PATH)) return new Response("", { status: 404 });
      if (starting === "told") server.app({ state: "running", url: "http://localhost:4000/" });
      starting = starting === "pressed" ? "told" : undefined;
      const tag = `"${version}"`, said = { ETag: tag, Date: new Date(state.now).toUTCString() };
      return one.tag === tag ? new Response(null, { status: 304, headers: said }) : Response.json(state, { headers: said });
    }) as typeof fetch,
  };
  async function reply<Name extends AppActName>(name: Name, args: AppActs[Name]): Promise<ActReply> {
    const instead = insteadOf(state, name, args);
    if (instead) return instead;
    // Its app is no record of a decision. There is none behind this project: only an address, once it was seen starting.
    if (name === "try-it" || name === "stop-trying") {
      server.app({ state: name === "try-it" ? "starting" : "stopped" });
      starting = name === "try-it" ? "pressed" : undefined;
      return { ok: true };
    }
    // No file is behind this project, and nothing in the records says what is in one.
    if (name === "my-version-back") return { ok: true, id: (args as AppActs["my-version-back"]).id };
    const before = new Set(state.nodes.map((n) => n.id)), after = await actOn(state, name, args);
    if (typeof after === "string") return { ok: false, said: after, ways: [{ label: "See pending work", open: "/pending" }] };
    server.change(after);
    const id = after.nodes.find((n) => n.kind === "request" && !before.has(n.id))?.id ?? (args as { id?: string }).id;
    return { ok: true, ...(id ? { id } : {}) };
  }
  return server;
}
export type FakeServer = ReturnType<typeof fakeServer>;
