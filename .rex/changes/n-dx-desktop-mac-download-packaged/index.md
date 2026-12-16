---
id: "37a9e55c-d227-4c2d-ac5a-3230795ef5b9"
type: "change"
title: "n-dx Desktop Mac download: packaged, signed and self-updating"
slug: "n-dx-desktop-mac-download-packaged"
shortTitle: "Desktop Mac download with updates"
summary: "People can download n-dx Desktop for Mac from the docs site, install it like any other app, and get new versions without reinstalling. Today it only runs from a source checkout."
intent: "The desktop beta (change 8fbc23b1, en-dash-consulting/n-dx#1197) runs only from a built checkout. This change makes it installable.\n\nDecisions (agreed 2026-12-14):\n- The app uses the user's installed `ndx`; it bundles neither Node nor the CLI. A second copy would compete for the one per-user hub, because `ndx start` replaces a hub that runs a different build.\n- Installers are attached to GitHub Releases. The download button lives on docs.n-dx.dev, built from `docs/` in this repository.\n- Updates use `electron-updater` with a generic feed: a small metadata file on the docs site pointing at the release assets. Not the GitHub \"latest release\" lookup: each n-dx version creates about 16 releases here, one per package, so \"latest\" is never the desktop app. Not Electron's built-in updater: it has no Linux support, and Linux is the next phase.\n- macOS only here. Linux and WSL2 are a separate change. Native Windows is out of scope while n-dx lists it as experimental.\n\nNeeds from the owner before signing can start: a paid Apple Developer Program membership, a Developer ID Application certificate, and an App Store Connect API key."
amends: [{"target":"d364ce64-0c5a-4c60-b99c-91094a43d2c1","delta":"modified","summary":"The desktop app can be downloaded, set itself up against an installed ndx, and update itself safely","criteria":{"add":[{"id":"desktop-first-run-setup","text":"Opened without a terminal, the app finds the installed ndx, says how to install or update it when it is missing or too old, and can start the hub."},{"id":"desktop-installable","text":"The app installs from a downloaded package that the operating system opens without a security override."},{"id":"desktop-safe-updates","text":"A new version is downloaded in the background and installed only when the user agrees, leaving the hub and agent runs going."}]}}]
priority: "high"
discoveredFrom: {"item":"8fbc23b1-709a-483c-89c7-e7beca1211a4"}
tags:
  - "desktop"
  - "release"
---
