import { createMemoryAdapter, type Principal } from "@graview/core";
import { openStore } from "@graview/ship/browser";
import type { AppState } from "../contract.js";
import { app, type AppStore } from "../domain/app.js";
import { policy } from "../domain/policy.js";

/** The person at this computer. */
export const YOU: Principal = { kind: "human", id: "you", roles: ["owner"] };

/** What an answer says besides its records: the clock, what could not be read, and what this server can do. */
export type Said = Pick<AppState, "now" | "gaps" | "can" | "more"> & {
  /** When `now` was read, by this computer's clock, so the time since can be told without trusting that the two agree. */
  heardAt: number;
};

export interface Records {
  store: AppStore;
  /** Puts an answer's records in place of the ones here, as one change. The only way anything gets in. */
  take: (answer: AppState) => void;
}

/**
 * An empty store and the way answers get into it. In memory and new every
 * time: the records are the server's, and remembering them in this browser
 * would only keep an old copy.
 */
export async function openRecords(): Promise<Records> {
  let now = new Date().toISOString();
  const { store } = await openStore({
    app, adapter: createMemoryAdapter(), fresh: true, storeOptions: { principal: YOU, policy, now: () => now },
  });
  return {
    store,
    take(answer) {
      now = answer.now;
      // No history comes with it, so a window left open for days holds one answer and not every one it read.
      store.adopt({ snapshot: { nodes: answer.nodes, edges: answer.edges } as never, log: [] });
    },
  };
}

/** A store holding one answer's records. */
export async function storeOf(answer: AppState): Promise<AppStore> {
  const { store, take } = await openRecords();
  take(answer);
  return store;
}
