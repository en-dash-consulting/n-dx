/**
 * Copy the shell renderer's static files into dist/renderer/ after tsc.
 *
 * tokens.css is copied from the dashboard at build time, so the shell is styled
 * with the dashboard's real colour, type and spacing tokens and changes when
 * they do. A build-time file read, not a runtime import of @n-dx/web.
 */
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(pkg, "dist", "renderer");

/** [source, file name in dist/renderer] */
export const ASSETS = [
  [join(pkg, "src", "renderer", "index.html"), "index.html"],
  [join(pkg, "src", "renderer", "shell.css"), "shell.css"],
  [join(pkg, "..", "web", "src", "viewer", "styles", "tokens.css"), "tokens.css"],
];

mkdirSync(out, { recursive: true });
for (const [source, name] of ASSETS) copyFileSync(source, join(out, name));
