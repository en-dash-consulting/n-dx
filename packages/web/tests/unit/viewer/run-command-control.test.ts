// @vitest-environment jsdom
/**
 * The run control in the top bar: closed on its own, and open where the address
 * asks for what the command said, which is where the desktop app's result page
 * sends somebody whose app didn't start.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { h } from "preact";
import { act } from "preact/test-utils";
import { RunCommandControl } from "../../../src/viewer/components/run-command-control.js";
import { cleanupRenderedDiv, renderToDiv } from "../../helpers/preact-test-support.js";

const ANSWER = {
  commands: [{ id: "npm:dev", label: "npm run dev", kind: "run", source: "package.json" }],
  status: { running: false, kind: "run", label: "npm run dev", output: "Error: no such map\n  at one\n  at two\n  at three\n", exitCode: 1, error: "Exited with code 1" },
};
let root: HTMLDivElement | undefined;

async function openAt(address: string): Promise<HTMLDivElement> {
  history.replaceState(null, "", address);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.endsWith("/status") ? ANSWER.status : ANSWER)));
  root = renderToDiv(h(RunCommandControl, {}));
  // The router has the address without it by the time the commands are known.
  history.replaceState(null, "", "/");
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  return root;
}

afterEach(() => {
  if (root) cleanupRenderedDiv(root);
  vi.unstubAllGlobals();
});

describe("the run control", () => {
  it("is closed when the dashboard opens", async () => {
    expect((await openAt("/")).querySelector(".runcmd-menu")).toBeNull();
  });

  it("shows all the command said when the address asks for it, and can be closed", async () => {
    const shown = await openAt("/?run=output");
    expect(shown.querySelector(".runcmd-menu")!.textContent).toContain("Error: no such map");
    act(() => { shown.querySelector<HTMLButtonElement>(".runcmd-btn")!.click(); });
    expect(shown.querySelector(".runcmd-menu")).toBeNull();
  });
});
