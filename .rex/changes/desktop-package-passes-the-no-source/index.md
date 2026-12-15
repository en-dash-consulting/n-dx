---
id: "46546657-b9a1-4f12-b0b7-8761e8731fa3"
type: "change"
title: "Desktop package passes the no-source-maps publish check"
slug: "desktop-package-passes-the-no-source"
summary: "The pull request for the desktop beta fails one automated check because the desktop package does not say which files it would ship. This declares them so the check passes."
intent: "CI's \"Check no source maps in publish\" step runs `pnpm pack --dry-run` in every package, private ones included, and fails on `.map` files. `@n-dx/desktop` has no `files` list, so its `dist/**/*.js.map` are listed. Seen on en-dash-consulting/n-dx#1197."
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "high"
discoveredFrom: {"item":"8fbc23b1-709a-483c-89c7-e7beca1211a4"}
tags:
  - "desktop"
  - "ci"
---
