import type { AppState } from "../../src/contract.js";
import { fixture } from "../../src/source/fixture.js";
import { fakeServer } from "./server.js";

/** The server `pnpm dev` asks: over the file NDX_APP_STATE names (vite.config.ts), or the invented project when it names none. */
export async function practiceServer(): Promise<typeof fetch> {
  const named = await fetch("/named-state");
  if (!named.ok) throw new Error(await named.text());
  return fakeServer(named.status === 204 ? fixture : await named.json() as AppState).fetch;
}
