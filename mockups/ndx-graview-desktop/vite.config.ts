import { devFiles, studioDoor } from "@graview/ship/dev";
import { defineConfig } from "vitest/config";

export default defineConfig({
  esbuild: { jsx: "automatic" },
  // The studio writes a declaration change into src/domain through this, and
  // a picture or a file put on a record is kept by devFiles, in development only.
  plugins: [studioDoor(), devFiles()],
  // The declaration compiles to dist/ for `graview check`; the site goes
  // somewhere else so neither build overwrites the other. ES2022 because
  // main.tsx awaits the store at the top level, and every browser the
  // framework supports (Safari 16.4+, Firefox 101+, Chromium 99+) has it.
  /*
   * THE FRAMEWORK SPLIT FROM THE APP, ALONG THE FRAMEWORK'S OWN TIER
   * BOUNDARY.
   *
   * A one-kind scaffold's first build used to print
   * "(!) Some chunks are larger than 500 kB" — a performance warning about
   * the framework, on the first command anybody runs. It was not wrong; it
   * was simply the first impression, and a scaffold that warns on its first
   * run teaches people to ignore build output.
   *
   * Measured on a one-kind app: as one bundle, 700 kB and a warning; as
   * framework-and-app, 512 + 189 and still a warning; headless / UI / app,
   * 218 + 295 + 189 and no warning at all. The headless half is core,
   * layout, tools and ship — the tiers with no React in them — and it
   * changes on a different schedule from the UI binding, so a returning
   * visitor keeps the larger half cached across every change to the app.
   */
  build: {
    outDir: "build",
    target: "es2022",
    rollupOptions: {
      /*
       * The router marks its build "use client" for React's server
       * components, which this page is not. Rollup says it set the line
       * aside, on every build; it is right to, so the first build stays quiet.
       */
      onwarn(warning, warn) {
        if (warning.code === "MODULE_LEVEL_DIRECTIVE" && warning.message.includes('"use client"')) return;
        warn(warning);
      },
      output: {
        /*
         * Which half a module belongs to, from its path alone: rollup ids
         * use forward slashes on every platform, and a framework package is
         * under "@graview/<name>" installed, or "packages/<name>" linked.
         */
        manualChunks(id: string) {
          /*
           * Vite's helper for a lazy import, in the chunk every other one
           * already imports and which imports none of them: left to rollup,
           * it lands in the UI half, the headless half imports it from
           * there, the two halves import each other, and the built page
           * stops at its first line ("Cannot access … before initialization").
           */
          if (id.includes("vite/preload-helper")) return "vendor";
          const parts = id.split("/");
          const owner = Math.max(parts.lastIndexOf("@graview"), parts.lastIndexOf("packages"));
          const name = owner === -1 ? undefined : parts[owner + 1];
          if (name && ["core", "layout", "tools", "ship"].includes(name)) return "graview";
          if (name && ["react", "primitives", "pages", "render", "embed", "studio"].includes(name)) {
            return "graview-ui";
          }
          const vendor = parts.lastIndexOf("node_modules");
          const from = vendor === -1 ? undefined : parts[vendor + 1];
          // Zod rides with the headless half, which is what declares against
          // it: in the other chunk the two would import each other.
          if (from === "zod") return "graview";
          // React and the router keep their own, because they change on
          // nobody's schedule but their own.
          if (from && ["react", "react-dom", "react-router", "scheduler"].includes(from)) {
            return "vendor";
          }
          return undefined;
        },
      },
    },
  },
  server: { port: 5710, strictPort: true },
  test: { environment: "node" },
});
