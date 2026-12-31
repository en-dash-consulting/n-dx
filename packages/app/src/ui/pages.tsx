import { createPageRegistry, type PageComponent } from "@graview/pages";
import { registerDefaultViews } from "@graview/primitives";
import { createViews } from "@graview/react";
import { schema, type AppSchema } from "../domain/schema.js";
import { AskAbout } from "./ask-settle.js";
import { Ask } from "./ask.js";
import { Changes } from "./changes.js";
import { Page } from "./kit.js";
import type { Ctx } from "./model.js";
import { About, PartPage } from "./pages-about.js";
import { Building, Builds } from "./pages-build.js";
import { Computer } from "./pages-computer.js";
import { Health } from "./pages-health.js";
import { Home } from "./pages-home.js";
import { Pending } from "./pages-pending.js";
import { Result } from "./pages-result.js";
import { Usage } from "./pages-usage.js";
import { RequestPage } from "./request-page.js";
import { Shell } from "./shell.js";

type Drawn = PageComponent<AppSchema>;
const page = (component: (props: { context: Ctx }) => React.ReactNode) => component as Drawn;

/** A page that has its place and its name, and says that is all there is so far. */
const later = (title: string) => page(() => <Page narrow trail={[{ label: title }]} title={title} sub="This page isn't ready yet." />);

/** The pages that come after this one, by address. Each is replaced whole when it is built. */
export const LATER: Record<string, string> = {
  "/trust": "What your project may do",
};

/**
 * Our pages, over Graview's. A path written here is ours, and so is the page of
 * a request; every other kind's list and record still has Graview's own page
 * behind it, which is what Find opens.
 */
export function pages() {
  let registry = createPageRegistry<AppSchema, Drawn>(schema)
    .surface("shell", Shell as never, { without: ["bar", "places", "undo"] })
    .surface("home", page(Home))
    .register("request", "record", page(RequestPage))
    .route("/ask", page(Ask))
    .route("/ask/:id", page(AskAbout))
    .route("/about/changes", page(Changes))
    .route("/about", page(About))
    .route("/about/:part", page(PartPage))
    .route("/pending", page(Pending))
    .route("/building", page(Builds))
    .route("/building/:id", page(Building))
    .route("/result/:id", page(Result))
    .route("/health", page(Health))
    .route("/usage", page(Usage))
    .route("/computer", page(Computer))
    .section(["part", "ability", "rule"], "About this project", { path: "/about" })
    .section(["request", "step", "review", "problem", "run", "save"], "Pending work", { path: "/pending" })
    .section(["code", "finding", "check"], "Project health", { path: "/health" });
  for (const [path, title] of Object.entries(LATER)) registry = registry.route(path, later(title));
  return registry;
}

/** Graview's own views for every kind, for the records it draws. */
export const views = () => registerDefaultViews(schema, createViews(schema));
