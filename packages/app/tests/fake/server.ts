import { createMemoryAdapter, defineApp } from "@graview/core";
import { openStore } from "@graview/ship/browser";
import { APP_ACT_PATH, APP_STATE_PATH } from "../../src/contract.js";
import type { ActReply, AppActName, AppActs, AppState } from "../../src/contract.js";
import { acts } from "../../src/domain/acts.js";
import { app } from "../../src/domain/app.js";
import { fixture } from "../../src/source/fixture.js";
import { YOU } from "../../src/source/store.js";

/*
 * A PROJECT'S SERVER WITH NO PROJECT BEHIND IT, for the tests and `pnpm dev`.
 * It answers the contract's two addresses as the real one does: a state with
 * an ETag, a 304 while nothing changed, and a reply to every act.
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
  return {
    ...state,
    nodes: [...store.graph.allNodes()] as unknown as AppState["nodes"],
    edges: [...store.graph.allEdges()] as AppState["edges"],
  };
}

export interface Asked { method: string; path: string; tag: string | null; body?: unknown }

export function fakeServer(first: AppState = fixture) {
  let state = first, version = 1;
  const asked: Asked[] = [];
  const server = {
    /** Every request it was sent, oldest first. */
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
    fetch: (async (input, init) => {
      const path = String(input), headers = new Headers(init?.headers), method = init?.method ?? "GET";
      const body = init?.body ? { body: JSON.parse(String(init.body)) as unknown } : {};
      const one: Asked = { method, path, tag: headers.get("If-None-Match"), ...body };
      asked.push(one);
      await server.before(one);
      if (server.down) throw new TypeError("Failed to fetch");
      if (method === "POST") {
        const name = path.slice(path.indexOf(APP_ACT_PATH) + APP_ACT_PATH.length) as AppActName;
        return Response.json(server.replies[name] ?? await reply(name, one.body as never));
      }
      if (!path.endsWith(APP_STATE_PATH)) return new Response("", { status: 404 });
      const tag = `"${version}"`, said = { ETag: tag, Date: new Date(state.now).toUTCString() };
      return one.tag === tag ? new Response(null, { status: 304, headers: said }) : Response.json(state, { headers: said });
    }) as typeof fetch,
  };
  async function reply<Name extends AppActName>(name: Name, args: AppActs[Name]): Promise<ActReply> {
    const after = await actOn(state, name, args);
    if (typeof after === "string") return { ok: false, said: after, ways: [{ label: "See pending work", open: "/pending" }] };
    server.change(after);
    return { ok: true };
  }
  return server;
}
export type FakeServer = ReturnType<typeof fakeServer>;
