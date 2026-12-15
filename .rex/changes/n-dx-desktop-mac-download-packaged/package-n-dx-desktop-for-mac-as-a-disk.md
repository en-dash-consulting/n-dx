---
id: "99db54ed-0531-4e39-889a-aa76fe979101"
type: "task"
title: "Package n-dx Desktop for Mac as a disk image and an update archive"
slug: "package-n-dx-desktop-for-mac-as-a-disk"
shortTitle: "Package the desktop app for Mac"
summary: "Turns the desktop beta into a normal Mac app with its own icon that can be dragged into Applications."
description: "Add `electron-builder` as a pinned dev dependency of `packages/desktop` and a `package:mac` script that produces a `.dmg` (install) and a `.zip` (required by the updater) for Apple silicon and Intel. Decide between one universal build and two builds by measured size; the Electron app alone is about 250 MB unpacked.\n\n- App id, product name, icon from the existing n-dx logo, and license text (Elastic-2.0).\n- The packaged app contains only `dist/` and what it needs at run time: no source maps, tests or fixture scripts.\n- Keep current rules: `pnpm install` and CI do not download the Electron binary, and no other package depends on this one. Check `scripts/check-lockfile-integrity.mjs`, dependency review and `pnpm security:obfuscation` with the new dependency.\n- An unsigned local build must work for development without any Apple credentials.\n- Extend the smoke script with an option to run against the packaged app.\n\nSuggested model: Sonnet 5.5."
acceptanceCriteria:
  - "One command on a Mac produces a .dmg and a .zip that run on Apple silicon and Intel"
  - "The packaged app passes the smoke test against the fixture hub"
  - "The package holds no source maps, tests or fixture scripts"
  - "pnpm install still downloads no Electron binary, and CI's dependency checks pass"
priority: "high"
tags:
  - "desktop"
  - "release"
---
