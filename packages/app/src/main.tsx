import { createRoot } from "react-dom/client";
import { mountOf, projectOf } from "./base.js";
import { wearFrame } from "./frame.js";
import { followHub } from "./source/hub.js";
import { follow } from "./source/live.js";
import { reloadFor } from "./source/reload.js";
import { signedIn } from "./source/signed-in.js";
import { openRecords } from "./source/store.js";
import { wearTheme } from "./theme.js";
import "./ui/css/frame.css";
import "./ui/css/parts.css";
import "./ui/css/home.css";
import "./ui/css/product.css";
import "./ui/css/pending.css";
import "./ui/css/ask.css";
import "./ui/css/build.css";
import "./ui/css/care.css";
import "./ui/css/guide.css";
import "./ui/css/result.css";
import "./ui/css/trust.css";
import "./ui/css/drawings.css";
import { AppWindow } from "./ui/window.js";

/**
 * Who is asked. A built site asks the project's own server, through the
 * `fetch` the session script signs. `pnpm dev` has no server and asks a fake
 * one, over the invented project or a saved answer (tests/fake/dev.ts).
 * `import.meta.env.DEV` is false in a build, so none of that is in it.
 */
async function door(): Promise<typeof fetch> {
  if (import.meta.env.DEV) return (await import("../tests/fake/dev.js")).practiceServer();
  return (...asked) => window.fetch(...asked);
}

const root = document.getElementById("root");
if (!root) throw new Error("no #root");

/** The sign-in notice is read on a page that scrolls; the app's own page does not. */
const letItScroll = () => { document.body.style.overflow = "auto"; };

/** When the session ends, the session script puts its notice in place of the whole page, `root` included. */
const signedOut = () => {
  if (root.isConnected) return false;
  letItScroll();
  return true;
};

if (await signedIn()) {
  wearTheme();
  wearFrame();
  const basename = mountOf(window.location.pathname);
  const fetch = await door(), project = projectOf(basename);
  const live = follow(await openRecords(), { fetch, project, signedOut, reloadFor }), hub = followHub({ fetch, project });
  live.start();
  hub.start();
  createRoot(root).render(<AppWindow live={live} hub={hub} basename={basename} />);
} else {
  letItScroll();
}
