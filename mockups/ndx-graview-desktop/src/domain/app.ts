import { defineApp, readerSettings, Store, type GraviewApp, type StoreOptions } from "@graview/core";
import { brand } from "./brand.js";
import { mutations } from "./mutations.js";
import { policy } from "./policy.js";
import { schema, type Shop } from "./schema.js";

/*
 * THE WHOLE SURFACE, IN ONE OBJECT. The pages in src/ui are drawn over this;
 * so are Graview's own pages for every kind, which is what "Open the record"
 * opens. It names no pictures of its own: a calendar of what was kept and a
 * board of requests by stage were here, and our pages answer both better.
 */
export const app: GraviewApp<Shop> = defineApp({
  name: "n-dx",
  address: "@en-dash-consulting/ndx-desktop-prototype",
  schema,
  mutations,
  invariants: [],
  policy,
  brand,
  settings: readerSettings(),
  pages: {
    order: ["part", "ability", "request", "code", "finding", "rule", "check"],
    hide: ["project", "assistant", "use", "running", "leftover", "step", "review", "problem", "run", "save"],
  },
});

export type ShopStore = Store<Shop>;
export function createStore(options: Partial<StoreOptions<Shop>> = {}): ShopStore {
  return new Store<Shop>({ schema, mutations, policy, ...options });
}
export default app;
