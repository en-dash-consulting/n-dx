import { PagesApp } from "@graview/pages";
import { app, type AppStore } from "../domain/app.js";
import { brand } from "../domain/brand.js";
import { AnswerContext, YOU, type Said } from "../source/store.js";
import { pages, views } from "./pages.js";

const registry = pages(), drawn = views();

export interface WindowProps {
  store: AppStore;
  /** What the answer the store came from says besides its records. */
  said: Said;
  /** Where the pages are mounted (src/base.ts). */
  basename: string;
  /** For tests: the page to draw, with no real address behind it. */
  initialPath?: string;
}

/** The whole app over one store. */
export function AppWindow({ store, said, basename, initialPath }: WindowProps) {
  return (
    <AnswerContext.Provider value={said}>
      <PagesApp
        context={{ store, principal: YOU, brand, views: drawn, settings: app.settings ?? [], app, sceneUnderPages: false, quickAsk: false }}
        registry={registry}
        {...(basename ? { basename } : {})}
        {...(initialPath === undefined ? {} : { initialPath })}
      />
    </AnswerContext.Provider>
  );
}
