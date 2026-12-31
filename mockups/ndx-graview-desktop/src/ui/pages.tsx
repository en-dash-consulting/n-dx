import { createPageRegistry, type PageComponent } from "@graview/pages";
import { schema, type Shop } from "../domain/schema.js";
import { Changes } from "./changes.js";
import { Building, Builds, Result } from "./pages-build.js";
import { CleanUp, Computer, Health } from "./pages-care.js";
import { Ask } from "./ask.js";
import { Home } from "./pages-home.js";
import { About, Part, Pending } from "./pages-product.js";
import { Shell } from "./shell.js";
import { Usage } from "./usage.js";
import { Welcome } from "./welcome.js";

/**
 * Our pages, over Graview's. A path written here is ours; every kind's list,
 * record and picture still has Graview's own page behind it, which is what
 * "Open the record" opens.
 */
export function pages() {
  const page = (c: unknown) => c as PageComponent<Shop>;
  return createPageRegistry<Shop, PageComponent<Shop>>(schema)
    .surface("shell", Shell, { without: ["bar", "places", "undo"] })
    .surface("home", page(Home))
    .section(["part", "ability", "rule"], "About this project", { path: "/about" })
    .section(["request", "step", "review", "problem", "run", "save"], "Pending work", { path: "/pending" })
    .section(["code", "finding", "check"], "Project health", { path: "/health" })
    .route("/welcome", page(Welcome))
    .route("/ask", page(Ask)).route("/ask/:id", page(Ask))
    .route("/building", page(Builds)).route("/building/:id", page(Building))
    .route("/result/:id", page(Result))
    .route("/about/changes", page(Changes))
    .route("/about", page(About)).route("/about/:part", page(Part))
    .route("/pending", page(Pending))
    .route("/health", page(Health))
    .route("/usage", page(Usage))
    .route("/computer", page(Computer)).route("/computer/clean-up", page(CleanUp));
}
