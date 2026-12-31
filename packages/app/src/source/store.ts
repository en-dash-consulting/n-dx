import { createMemoryAdapter, type Principal } from "@graview/core";
import { openStore } from "@graview/ship/browser";
import { createContext } from "react";
import type { AppState } from "../contract.js";
import { app, type AppStore } from "../domain/app.js";
import { policy } from "../domain/policy.js";

/** The person at this computer. */
export const YOU: Principal = { kind: "human", id: "you", roles: ["owner"] };

/** What an answer says besides its records: the clock, what could not be read, and what this server can do. */
export type Said = Pick<AppState, "now" | "gaps" | "can" | "more">;

/**
 * What the pages read before a project answers. It says so itself, about
 * everything there is to read, so an empty page never reads as an empty project.
 */
export const NOTHING_YET: AppState = {
  contract: 1,
  version: "",
  now: new Date().toISOString(),
  nodes: [],
  edges: [],
  gaps: (["plan", "runs", "usage", "code", "computer", "history"] as const)
    .map((about) => ({ about, said: "These pages can't read your project yet, so nothing is shown here." })),
  can: [],
  more: {},
};

export const AnswerContext = createContext<Said>(NOTHING_YET);

/**
 * A store holding an answer's records. In memory and new every time: the
 * records are the server's, and remembering them in this browser would only
 * keep an old copy.
 */
export async function storeOf(answer: AppState): Promise<AppStore> {
  const { store } = await openStore({
    app,
    adapter: createMemoryAdapter(),
    seed: { nodes: answer.nodes, edges: answer.edges } as never,
    fresh: true,
    storeOptions: { principal: YOU, policy, now: () => answer.now, invariantOptions: { context: { today: answer.now.slice(0, 10) } } },
  });
  return store;
}
