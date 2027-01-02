import type { ActReply, TryIt } from "../../src/contract.js";
import { fixture } from "../../src/source/fixture.js";
import { TRUST_PATH } from "../../src/source/trust.js";
import type { FakeServer } from "../../tests/fake/server.js";
import { BYPASS, LONG, NEW_KIND, type FakeSettings } from "../../tests/fake/trust.js";
import { COPY } from "../../tests/fake/unbuilt.js";
import { withoutPlan } from "../../tests/made-up.js";

/*
 * WHAT THE BROWSER CHECK OPENS: every page that is drawn, over the invented
 * project. tests/browser-check.test.ts holds this list to src/ui/pages.tsx, so
 * a page that is drawn and not here fails there.
 */
export interface Opened {
  name: string;
  /** The page's address as src/ui/pages.tsx has it. */
  route: string;
  /** Where it is opened, for a record the invented project has. */
  path: string;
  /** What is opened over it. */
  over?: "find" | "guide";
  /** What the server is made to answer while it is open. It is put back after. */
  given?: (server: FakeServer) => void;
}

const asked = (said: string, more = "") => `/ask?said=${encodeURIComponent(said)}${more}`;
const PICTURE = "Let me put a drawing on a walk";
/** What a server says that may never read what was typed (packages/web/src/server/app/routes-app-act.ts). */
const NEVER: Extract<ActReply, { ok: false }> = {
  ok: false, said: "Claude can't read requests on this computer yet. You can save what you typed as it is, and agree on the details later.",
  ways: [{ label: "Save it as it is", act: "save", args: { said: PICTURE } }, { label: "See pending work", open: "/pending" }],
};
const BUSY: ActReply = {
  ok: false, said: "A build is using this project's plan right now.", needs: "busy",
  ways: [{ label: "Try again", act: "read", args: { said: PICTURE } }],
};
/** The question about sharing, with nothing agreed on and no part. */
const unsettled = (server: FakeServer) => server.change({ edges: fixture.edges.filter((e) => e.from !== "sharing") });

const having = (id: string, fields: Record<string, unknown>) =>
  ({ nodes: fixture.nodes.map((n) => (n.id === id ? { ...n, ...fields } : n)) });
/** Changes the request that is ready to try. */
const distance = (fields: Record<string, unknown>) => (server: FakeServer) => server.change(having("distance", fields));
const FAILED = { stage: "ready", trouble: "Some tests do not pass with this change." };
/** A build changed files of the person's own. More of them than are shown at once, and one with a long name. */
export const ownFiles = (id: string, fields: Record<string, unknown> = {}) => (server: FakeServer) => server.change({
  ...having(id, {
    filesKept: [
      "notes.txt", "a-drawing-of-the-whole-coast-with-every-harbor-and-lighthouse-on-it.png",
      "walk-1.gpx", "walk-2.gpx", "walk-3.gpx", "walk-4.gpx",
    ],
    troubleWhy: "The build changed 6 files of yours that weren't saved yet.", ...fields,
  }),
  can: [...fixture.can, "files-back", "files-fine"],
});
/** A build that was stopped, and what it had done could not be set aside yet. */
export const LEFT = {
  stage: "out", outWas: "building", trouble: "What it had done is still in the folder.",
  troubleWhy: "app.log keeps changing, so it could not be set aside.", stillInFolder: true,
};
/** Files somebody added and that aren't saved: several to choose from, and the one the AI mentioned. */
const MANY = [
  "a-drawing-of-the-whole-coast-with-every-harbor-and-lighthouse-on-it.png", "notes.txt", ...[1, 2, 3, 4].map((n) => `walk-${n}.gpx`),
].map((path) => ({ path, fingerprint: path }));
const mentioned = (files = MANY.slice(0, 1)) => (server: FakeServer) => server.change({
  ...having("distance", {
    ...FAILED, stillInFolder: true, toSave: { said: `The AI mentioned ${files[0]!.path}, which isn't saved yet.`, files },
  }),
  can: [...fixture.can, "save-files", "my-version-back"],
});
/** Nothing was ever kept, and the only thing that was asked for was stopped. */
const stoppedFirst = (server: FakeServer) => {
  const { nodes } = having("search", { stage: "out", outWas: "building" });
  const here = nodes.filter((n) => n.kind !== "request" || n.id === "search");
  const has = (id: string) => here.some((n) => n.id === id);
  server.change({
    nodes: here.map((n) => (n.kind === "project" ? { ...n, firstKept: undefined } : n)), more: {},
    edges: fixture.edges.filter((e) => has(e.from) && has(e.to)),
  });
};
/** Has the project's own app in one of its states. */
const itsApp = (tryIt: TryIt) => (server: FakeServer) => server.app(tryIt);
/** The app that runs goes on while the request it was started for is built again. */
const builtAgain = (server: FakeServer) => { distance({ stage: "building" })(server); server.app({ state: "running" }); };
/** And while that request has left the plan. */
const leftThePlan = (server: FakeServer) => {
  server.change({ nodes: fixture.nodes.filter((n) => n.id !== "distance"), edges: fixture.edges.filter((e) => e.from !== "distance" && e.to !== "distance") });
  server.app({ state: "running" });
};

const CONFIG = [".n-dx.json", ".mcp.json"];
const may = (settings: Partial<FakeSettings>) => (server: FakeServer) => server.trust.change(settings);
const allowed = (server: FakeServer) => server.trust.allowed();
const unreadable = (server: FakeServer) => { server.trust.instead[TRUST_PATH] = () => Response.json({}); };

export const PAGES: Opened[] = [
  { name: "Home", route: "/", path: "/" },
  { name: "Asking, before anything is typed", route: "/ask", path: "/ask" },
  { name: "Asking, a draft", route: "/ask", path: asked(PICTURE) },
  { name: "Asking, one question", route: "/ask", path: asked("Something nicer") },
  { name: "Asking, an answer", route: "/ask", path: asked("Can I print a walk?") },
  { name: "Asking, it is here already", route: "/ask", path: asked("Weather on the day") },
  {
    name: "Asking where nothing is read", route: "/ask", path: asked(PICTURE),
    given: (server) => { server.replies.read = NEVER; },
  },
  {
    name: "Asking, a refusal with a note", route: "/ask", path: asked(PICTURE),
    given: (server) => {
      server.replies.read = { ...NEVER, ways: NEVER.ways.map((way) => ("act" in way ? { ...way, note: COPY } : way)) };
    },
  },
  { name: "Asking while a build has the plan", route: "/ask", path: asked(PICTURE), given: (server) => { server.replies.read = BUSY; } },
  { name: "A request that lacks everything", route: "/ask/:id", path: "/ask/sharing", given: unsettled },
  { name: "A request that lacks nothing", route: "/ask/:id", path: "/ask/search" },
  { name: "Pending work, just saved", route: "/pending", path: "/pending?saved=search" },
  { name: "About", route: "/about", path: "/about" },
  { name: "A part", route: "/about/:part", path: "/about/logbook" },
  { name: "What changed", route: "/about/changes", path: "/about/changes" },
  { name: "Pending work", route: "/pending", path: "/pending" },
  { name: "A request", route: "/requests/:id", path: "/requests/search" },
  { name: "Builds", route: "/building", path: "/building" },
  { name: "Builds, with the app running", route: "/building", path: "/building", given: itsApp({ state: "running" }) },
  { name: "A build", route: "/building/:id", path: "/building/photos" },
  { name: "A result, ready to try", route: "/result/:id", path: "/result/distance" },
  { name: "A result, its app stopped", route: "/result/:id", path: "/result/distance", given: itsApp({ state: "stopped" }) },
  { name: "A result, its app starting", route: "/result/:id", path: "/result/distance", given: itsApp({ state: "starting" }) },
  // Not with an address: nothing answers there, and a request that fails is a problem.
  { name: "A result, its app without an address", route: "/result/:id", path: "/result/distance", given: itsApp({ state: "running" }) },
  {
    name: "A result, its app didn't start", route: "/result/:id", path: "/result/distance",
    given: itsApp({ state: "failed", said: "Something else uses its port." }),
  },
  {
    name: "A result, with something wrong", route: "/result/:id", path: "/result/distance",
    given: distance({ trouble: "Some tests do not pass with this change.", troubleWhy: "They fail in files the build changed." }),
  },
  { name: "A result, built again while its app runs", route: "/result/:id", path: "/result/distance", given: builtAgain },
  { name: "A result that left the plan while its app runs", route: "/result/:id", path: "/result/distance", given: leftThePlan },
  { name: "A result, kept", route: "/result/:id", path: "/result/weather" },
  { name: "A result, set aside", route: "/result/:id", path: "/result/distance", given: distance({ stage: "out", outWas: "kept" }) },
  ...([["Its build", "/building"], ["Its result", "/result"], ["Its request", "/requests"]] as const).map(([name, route]): Opened => (
    { name: `Stopped, with its work still in the folder. ${name}`, route: `${route}/:id`, path: `${route}/distance`, given: distance(LEFT) }
  )),
  { name: "Stopped, with its work still in the folder. Pending work", route: "/pending", path: "/pending", given: distance(LEFT) },
  {
    name: "Stopped, and nothing can set its work aside", route: "/building/:id", path: "/building/distance",
    given: distance({ ...LEFT, stillInFolder: undefined }),
  },
  { name: "The first request, stopped. Its page", route: "/requests/:id", path: "/requests/search", given: stoppedFirst },
  { name: "The first request, stopped. Home", route: "/", path: "/", given: stoppedFirst },
  {
    name: "Failed, with files of the person's own", route: "/building/:id", path: "/building/distance",
    given: ownFiles("distance", FAILED),
  },
  { name: "Stopped over an unsaved file. Its build", route: "/building/:id", path: "/building/distance", given: mentioned() },
  { name: "Stopped over several unsaved files. Its request", route: "/requests/:id", path: "/requests/distance", given: mentioned(MANY) },
  { name: "Ready to try, with files of the person's own", route: "/result/:id", path: "/result/distance", given: ownFiles("distance") },
  { name: "A request with files of the person's own", route: "/requests/:id", path: "/requests/distance", given: ownFiles("distance") },
  { name: "Going on, with files of the person's own", route: "/building/:id", path: "/building/photos", given: ownFiles("photos") },
  ...([
    ["Its build", "/building/:id", "/building/distance"], ["Its request", "/requests/:id", "/requests/distance"],
    ["Pending work", "/pending", "/pending"], ["Home", "/", "/"],
  ] as const).map(([name, route, path]): Opened => (
    { name: `Failed, with its work still in the folder. ${name}`, route, path, given: distance({ ...FAILED, stillInFolder: true }) }
  )),
  ...([
    ["Not set up. Home", "/", "not set up"], ["No plan. Home", "/", "no plan"], ["An older plan. Home", "/", "older plan"],
    ["An older plan. Pending work", "/pending", "older plan"], ["An older plan. About", "/about", "older plan"],
  ] as const).map(([name, path, why]): Opened => ({ name, route: path, path, given: (server) => server.change(withoutPlan(why)) })),
  { name: "Project health", route: "/health", path: "/health" },
  { name: "Project health, a group picked", route: "/health", path: "/health?code=pages-code" },
  { name: "Usage", route: "/usage", path: "/usage" },
  { name: "This computer", route: "/computer", path: "/computer" },
  { name: "What it may do", route: "/trust", path: "/trust" },
  { name: "What it may do, allowed before", route: "/trust", path: "/trust", given: may({ allowed: "an older one" }) },
  { name: "What it may do, allowed", route: "/trust", path: "/trust", given: allowed },
  { name: "What it may do, nothing is wider", route: "/trust", path: "/trust", given: may({ findings: [] }) },
  { name: "What it may do, with no words for it", route: "/trust", path: "/trust", given: may({ findings: [NEW_KIND] }) },
  { name: "What it may do, a long name", route: "/trust", path: "/trust", given: may({ findings: [BYPASS, LONG] }) },
  { name: "What it may do, not readable", route: "/trust", path: "/trust", given: unreadable },
  { name: "Settings that changed", route: "/trust", path: "/trust", given: may({ findings: [], changed: CONFIG }) },
  { name: "Settings that changed, not known which", route: "/trust", path: "/trust", given: may({ findings: [], changed: "lost" }) },
  { name: "Find over Home", route: "/", path: "/", over: "find" },
  { name: "The Guide over Home", route: "/", path: "/", over: "guide" },
];

export interface Look { width: number; height: number; scheme: "dark" | "light" }
const SIZES = [{ width: 1360, height: 900 }, { width: 930, height: 700 }];
export const LOOKS: Look[] = SIZES.flatMap((size) => [{ ...size, scheme: "dark" }, { ...size, scheme: "light" }]);
