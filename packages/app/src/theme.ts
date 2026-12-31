import { themeCss } from "@graview/primitives";
import { brand } from "./domain/brand.js";
import { session, type SchemeName } from "./ui/session.js";

/* Dark unless the person chose light. `?theme=light` asks for one visit, for a picture or a check. */
const KEPT = "ndx-app:scheme";

function chosen(): SchemeName {
  const asked = new URLSearchParams(window.location.search).get("theme");
  if (asked === "light" || asked === "dark") return asked;
  try {
    return localStorage.getItem(KEPT) === "light" ? "light" : "dark";
  } catch {
    return "dark"; // storage is blocked in this browser, so there is no choice to read
  }
}

/** Puts Graview's theme on the page, and changes it whenever the person does. */
export function wearTheme(): void {
  const sheet = new CSSStyleSheet();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  let worn: SchemeName | undefined;
  const wear = () => {
    const { scheme } = session.get();
    if (scheme === worn) return;
    const first = worn === undefined;
    worn = scheme;
    sheet.replaceSync(themeCss(scheme, brand));
    document.documentElement.dataset["graviewScheme"] = scheme;
    // n-dx Desktop reads this one, as it does on the dashboard, and draws the window's frame to match.
    document.documentElement.dataset["theme"] = scheme;
    if (first) return;
    try {
      localStorage.setItem(KEPT, scheme);
    } catch {
      // Storage is blocked: the look still changes, for this visit.
    }
  };
  session.set({ scheme: chosen() });
  wear();
  session.heard(wear);
}
