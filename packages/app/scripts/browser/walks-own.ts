import { ownFiles } from "./pages.js";
import { button, headed, holds, type Walk } from "./walks.js";

/* THE PERSON'S OWN FILES, AND WHAT A BUILD DOES TO THEIR FOLDER. */

const TITLE = "Distance in miles is ready to try";

export const OWN_WALKS: Walk[] = [
  {
    name: "Putting back files of one's own that a build changed", from: "/result/distance",
    async go({ page, server }) {
      // One server answers every look, so what it was asked before this walk is not counted.
      const asks = () => server.asked.filter((one) => one.path.endsWith("/act/files-back")).length, before = asks();
      ownFiles("distance")(server);
      const panel = page.locator("main section").filter({ has: page.getByRole("heading", { name: "Your own files", exact: true }) });
      await panel.getByText("notes.txt", { exact: true }).waitFor();
      await button(page, "Show all 6");
      await panel.getByText("walk-4.gpx", { exact: true }).waitFor();
      await button(page, "Put them back as they were");
      await panel.waitFor({ state: "detached" });
      await holds(page, page.locator("h1 .nx-heading"), TITLE);
      await headed(page, TITLE);
      if (asks() !== before + 1) throw new Error("it wasn't asked for once");
    },
  },
  {
    name: "Rex on the first screen, under what a build does to the folder", from: "/building/photos",
    async go({ page }) {
      await page.locator("main").getByText("Better not change anything in this folder while it builds.").waitFor();
      const box = await page.locator(".nx-watch .box").boundingBox(), { height } = page.viewportSize()!;
      // His feet can be cut off in a low window. That he is there, and what he does, can't.
      if (!box || box.y + box.height / 2 > height) throw new Error("Rex is not on the first screen");
    },
  },
];
