// @vitest-environment jsdom
/** The trust strip's own request against the real route, with a trust store of its own. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ServerContext } from "../../src/server/types.js";
import { handleTrustRoute } from "../../src/server/routes-trust.js";
import { RepoTrustStrip } from "../../src/viewer/components/repo-trust-strip.js";
import { startRouteTestServer, type RouteTestServer } from "../helpers/server-route-test-support.js";

let projectDir: string;
let home: string;
let savedHome: string | undefined;
let route: RouteTestServer;
let root: HTMLElement;

const allowCommands = (...allowedCommands: string[]) =>
  writeFile(join(projectDir, ".hench", "config.json"), JSON.stringify({ guard: { allowedCommands } }));
const recorded = () => (existsSync(join(home, "trust")) ? readdirSync(join(home, "trust")) : []);
const stateNow = async () => (await (await fetch(`${route.baseUrl}/api/trust`)).json()).state;
const pressTrust = () =>
  act(() => { Array.from(root.querySelectorAll("button")).find((b) => b.textContent === "Trust this configuration")!.click(); });

beforeEach(async () => {
  projectDir = await mkdtemp(join(tmpdir(), "trust-strip-"));
  home = await mkdtemp(join(tmpdir(), "trust-strip-home-"));
  savedHome = process.env.NDX_HOME;
  process.env.NDX_HOME = home;
  await mkdir(join(projectDir, ".hench"), { recursive: true });
  await allowCommands("npm", "curl");
  const ctx: ServerContext = { projectDir, svDir: join(projectDir, ".sourcevision"), rexDir: join(projectDir, ".rex"), dev: false };
  route = await startRouteTestServer((req, res) => handleTrustRoute(req, res, ctx));
  root = document.body.appendChild(document.createElement("div"));
  const fetchImpl = ((path: string, init?: RequestInit) => fetch(`${route.baseUrl}${path}`, init)) as typeof fetch;
  act(() => { render(h(RepoTrustStrip, { fetchImpl }), root); });
  await vi.waitFor(() => expect(root.querySelector(".repo-trust-strip")).not.toBeNull());
});

afterEach(async () => {
  act(() => { render(null, root); });
  root.remove();
  await route.close();
  if (savedHome === undefined) delete process.env.NDX_HOME;
  else process.env.NDX_HOME = savedHome;
  for (const dir of [projectDir, home]) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it("trusts the settings it shows", async () => {
  pressTrust();
  await vi.waitFor(() => expect(root.querySelector(".repo-trust-strip")).toBeNull());
  expect(await stateNow()).toBe("trusted");
  expect(recorded()).toHaveLength(1);
});

it("records nothing when the settings changed since, shows the new ones, and the next press trusts those", async () => {
  await allowCommands("npm", "curl", "sudo");
  pressTrust();
  await vi.waitFor(() => expect(root.querySelector(".repo-trust-strip__error")).not.toBeNull());
  expect(root.querySelector(".repo-trust-strip__error")!.textContent).toMatch(/changed.*nothing was accepted/);
  expect(root.querySelector(".repo-trust-strip__details")!.textContent).toContain("sudo");
  expect(recorded()).toEqual([]);
  expect(await stateNow()).toBe("untrusted");

  pressTrust();
  await vi.waitFor(() => expect(root.querySelector(".repo-trust-strip")).toBeNull());
  expect(await stateNow()).toBe("trusted");
  expect(recorded()).toHaveLength(1);
});
