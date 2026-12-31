import { defineApp, readerSettings, type GraviewApp, type Store } from "@graview/core";
import { brand } from "./brand.js";
import { policy } from "./policy.js";
import { schema, type AppSchema } from "./schema.js";

/*
 * THE WHOLE SURFACE, IN ONE OBJECT. The pages in src/ui are drawn over this;
 * so are Graview's own pages for every kind.
 */
export const app: GraviewApp<AppSchema> = defineApp({
  name: "n-dx",
  address: "@en-dash-consulting/ndx-app",
  schema,
  // Acts go to the server, so the store has none of its own (policy.ts).
  mutations: [],
  invariants: [],
  policy,
  brand,
  settings: readerSettings(),
  pages: {
    order: ["part", "ability", "request", "code", "finding", "rule", "check"],
    hide: ["project", "assistant", "use", "running", "leftover", "step", "review", "problem", "run", "save"],
  },
});

export type AppStore = Store<AppSchema>;
