import state from "../../tests/fixtures/state.json";
import type { AppState } from "../contract.js";
import type { AppStore } from "../domain/app.js";
import { storeOf } from "./store.js";

/**
 * AN INVENTED PROJECT, for `pnpm dev` and the tests. The built site must not
 * hold it: src/main.tsx imports this file only in a branch Vite removes from
 * a build, and tests/built-site.test.ts reads the built files to be sure.
 */
export const fixture = state as unknown as AppState;
export const fixtureStore = (): Promise<AppStore> => storeOf(fixture);
