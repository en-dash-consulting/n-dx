---
id: "19f9a254-3347-4432-8b98-cdaa56537c84"
type: "task"
title: "Bundle the rex and hench CLIs into the standalone executable"
slug: "bundle-the-rex-and-hench-clis-into-the"
summary: "The Mac app and the standalone download will start commands two to three times faster, because each tool ships as a few dozen larger files where it now ships as hundreds of small ones."
description: "Add a script, for example `scripts/bundle-clis.mjs`, that takes an installed `node_modules` directory and replaces `@n-dx/rex/dist/cli/index.js` and `@n-dx/hench/dist/cli/index.js` with esbuild bundles. `scripts/build-exe.mjs` runs it on the staged install, after `stageInstall()` and before the payload is packed. It must never write to the checkout's own `packages/*/dist`.\n\nSettings that worked in the prototype: ESM, `platform: node`, `splitting: true`, `target: node22`, `@n-dx/*` included in the bundle, `fsevents` external, and a banner that defines `require`, `__filename` and `__dirname` for CommonJS dependencies.\n\n- Every launcher starts a CLI by the path `dist/cli/index.js`, so keep that path as the entry and change no launcher.\n- Put shared chunks in `dist/bundle/`, two levels below the package root. hench finds its version, its package root and the rex CLI relative to its own file (`toolchain-identity.ts`, `agent-mcp-config.ts`, `slug-migration-offer.ts`), and those lookups resolve correctly from that depth. Cover this with a test, because nothing else would catch a wrong depth.\n- Keep the original modules: web and sourcevision load rex and other packages as libraries.\n- Resolve esbuild from `packages/web`, as `scripts/build-iso-skill.mjs` does.\n- Keep third-party licence comments in the output.\n\nBoth bundles together add about 1.7 MB compressed. Note the step in `packages/desktop/AGENTS.md` or the standalone executable's docs. The sealed-runtime check in `packages/desktop/scripts/sealed-runtime.mjs` must keep passing."
acceptanceCriteria:
  - "In the staged install, rex and hench start from a bundle at dist/cli/index.js, and no launcher changed"
  - "A test bundles a temporary install and checks that rex --help, rex status and hench --help give the same output and exit code as the unbundled CLIs"
  - "From a bundle, hench reports its real version, finds its own package root and finds the rex CLI beside it; a test covers all three"
  - "Running build-exe leaves packages/rex/dist and packages/hench/dist in the checkout unchanged"
  - "The build fails with a clear message if a bundle cannot be made; it never ships a half-bundled install"
  - "Third-party licence comments are kept in the bundled output"
  - "The sealed-runtime check still passes for a Mac app built with the bundles"
priority: "medium"
tags:
  - "performance"
  - "build"
  - "desktop"
source: "ndx-capture"
---
