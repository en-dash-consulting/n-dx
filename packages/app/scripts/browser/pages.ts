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
}
export const PAGES: Opened[] = [
  { name: "Home", route: "/", path: "/" },
  { name: "About", route: "/about", path: "/about" },
  { name: "A part", route: "/about/:part", path: "/about/logbook" },
  { name: "What changed", route: "/about/changes", path: "/about/changes" },
  { name: "Pending work", route: "/pending", path: "/pending" },
  { name: "A request", route: "/requests/:id", path: "/requests/search" },
  { name: "Builds", route: "/building", path: "/building" },
  { name: "A build", route: "/building/:id", path: "/building/photos" },
  { name: "Project health", route: "/health", path: "/health" },
  { name: "Project health, a group picked", route: "/health", path: "/health?code=pages-code" },
  { name: "Usage", route: "/usage", path: "/usage" },
  { name: "This computer", route: "/computer", path: "/computer" },
  { name: "Find over Home", route: "/", path: "/", over: "find" },
  { name: "The Guide over Home", route: "/", path: "/", over: "guide" },
];

export interface Look { width: number; height: number; scheme: "dark" | "light" }
const SIZES = [{ width: 1360, height: 900 }, { width: 930, height: 700 }];
export const LOOKS: Look[] = SIZES.flatMap((size) => [{ ...size, scheme: "dark" }, { ...size, scheme: "light" }]);
