import { createRoot } from "react-dom/client";
import { mountOf } from "./base.js";
import type { AppState } from "./contract.js";
import { signedIn } from "./source/signed-in.js";
import { NOTHING_YET, storeOf } from "./source/store.js";
import { wearTheme } from "./theme.js";
import "./ui/css/frame.css";
import "./ui/css/parts.css";
import "./ui/css/home.css";
import "./ui/css/drawings.css";
import { AppWindow } from "./ui/window.js";

/**
 * What to show. `pnpm dev` shows the invented project. A built site has no
 * project's records until these pages read the server's answer, and says so.
 * `import.meta.env.DEV` is false in a build, so the fixture is not in it.
 */
async function answer(): Promise<AppState> {
  if (import.meta.env.DEV) return (await import("./source/fixture.js")).fixture;
  return NOTHING_YET;
}

const root = document.getElementById("root");
if (!root) throw new Error("no #root");
if (await signedIn()) {
  wearTheme();
  const state = await answer();
  createRoot(root).render(<AppWindow store={await storeOf(state)} said={state} basename={mountOf(window.location.pathname)} />);
} else {
  // The sign-in notice is read on a page that scrolls; the app's own page does not.
  document.body.style.overflow = "auto";
}
