import { defineConfig } from "vite";

/** Which chunk a module belongs to, from its path alone: rollup ids use forward slashes on every platform. */
function chunkOf(id: string): string | undefined {
  // Vite's helper for a lazy import: left to rollup it lands in one Graview half and makes the two import each other.
  if (id.includes("vite/preload-helper")) return "vendor";
  const parts = id.split("/");
  const owner = parts.lastIndexOf("@graview");
  const name = owner === -1 ? undefined : parts[owner + 1];
  if (name && ["core", "layout", "tools", "ship"].includes(name)) return "graview";
  if (name) return "graview-ui";
  const vendor = parts.lastIndexOf("node_modules");
  const from = vendor === -1 ? undefined : parts[vendor + 1];
  // Zod rides with the headless half, which declares against it.
  if (from === "zod") return "graview";
  if (from && ["react", "react-dom", "react-router", "scheduler"].includes(from)) return "vendor";
  return undefined;
}

export default defineConfig({
  // The project's server answers these pages under /app/, /p/<id>/app/ and /p/<id>/w/<key>/app/, so the build
  // may name no absolute address. The server points the page's own links back up to where it is mounted.
  base: "./",
  esbuild: { jsx: "automatic" },
  build: {
    outDir: "dist",
    target: "es2022",
    // A drawing small enough to inline would still be a data: address; keep every asset a file with a hashed name.
    assetsInlineLimit: 0,
    rollupOptions: { output: { manualChunks: chunkOf } },
  },
  server: { port: 5720, strictPort: true },
});
