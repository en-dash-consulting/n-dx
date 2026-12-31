/// <reference types="vite/client" />
import { createMemoryAdapter } from "@graview/core";
import { PagesApp } from "@graview/pages";
import { themeCss, type Scheme } from "@graview/primitives";
import { openStore } from "@graview/ship/browser";
import { createRoot } from "react-dom/client";
import { seed, TODAY } from "./data/seed.js";
import { foundIn, setUpIn, type Way } from "./data/projects.js";
import { arriving, joined, openOn, SCENES } from "./data/words.js";
import { app } from "./domain/app.js";
import { brand } from "./domain/brand.js";
import { policy } from "./domain/policy.js";
import { startBuilder } from "./ui/builder.js";
import { YOU } from "./ui/model.js";
import { pages } from "./ui/pages.js";
import { session } from "./ui/session.js";
import { views } from "./ui/views.js";

/*
 * A PROTOTYPE OPENS THE SAME WAY EVERY TIME. The store is in memory and
 * starts from the sample shop, changed only by the moment asked for
 * (`?scene=12`), so an address shown in a meeting shows the same thing the
 * next day. Everything you do after that is real until you reload.
 */
const asked = new URLSearchParams(window.location.search);
const at = Number(asked.get("scene")) - 1;
const scene = SCENES[at];
const shop = structuredClone(seed) as Parameters<NonNullable<(typeof SCENES)[number]["seed"]>>[0];
scene?.seed?.(shop);
/* Another project: `?project=sample` opens it, `/welcome?start=folder` sets one up beside the ones already here. */
const other = asked.get("project"), start = asked.get("start") as Way | null;
if (other) openOn(shop, other, asked.has("ready"));
/* The same change on two computers: `?joined=1` is the teammate's, with what they heard back in `reply` and `says`; `?sent=1` is the owner's. */
const reply = asked.get("reply") as Parameters<typeof joined>[1] | null;
if (asked.has("joined")) (reply ? joined("sent", reply, asked.get("says") ?? undefined) : joined())(shop);
if (asked.has("sent")) arriving()(shop);
if (start) setUpIn(shop as never, foundIn(start, asked.get("name") ?? undefined, asked.get("say") ?? undefined), start === "practice" ? [foundIn("folder")] : [foundIn("practice"), ...(start === "new" ? [foundIn("folder")] : [])]);
session.set({ ...(start ? { settingUp: start, saying: asked.get("say") ?? "" } : {}), ...(scene?.session ?? {}), scene: scene ? at : null, scheme: asked.get("theme") === "light" ? "light" : "dark" });

const sheet = new CSSStyleSheet();
document.adoptedStyleSheets = [sheet];
let worn: Scheme | undefined;
const wear = () => {
  const { scheme } = session.get();
  if (scheme === worn) return;
  worn = scheme;
  sheet.replaceSync(themeCss(scheme, brand));
  document.documentElement.dataset["graviewScheme"] = scheme;
};
wear();
session.heard(wear);

const { store } = await openStore({ app, adapter: createMemoryAdapter(), seed: shop as never, fresh: true, storeOptions: { principal: YOU, policy, invariantOptions: { context: { today: TODAY } } } as never });
startBuilder(store as never);

createRoot(document.getElementById("root")!).render(
  <PagesApp
    context={{ store, principal: YOU, brand, views: views(), settings: app.settings ?? [], app, sceneUnderPages: false, quickAsk: false } as never}
    registry={pages() as never}
  />,
);
(window as unknown as Record<string, unknown>)["__graviewReady"] = { scene: at };
