---
id: "4b17827f-df45-401c-a67f-40a2e234a98a"
type: "change"
title: "The desktop app can open the new pages"
slug: "the-desktop-app-can-open-the-new-pages"
summary: "A setting in the desktop app switches a project to the new look, and tells you when a build is ready even if the window is closed."
intent: "Desktop comes first for the new look. It is a preview: off by default, one press to turn on and off, and the dashboard is one press away. How it is built, and the rules every page and answer keeps to: `docs/architecture/desktop-new-look.md`. Read it first; it wins over any design note. What goes between server and pages: `packages/web/src/shared/app-contract.ts`, which the change before this one adds, and its copy `packages/app/src/contract.ts`. The look and the words of the pages come from the prototype Ryan reviewed page by page, `mockups/ndx-graview-desktop/` on the branch `feat/ui-ux-prototype-refinement-fa4275`; its README says why each page is as it is."
acceptanceCriteria:
  - "With the new look off, the desktop app is exactly as it was"
  - "With it on, a project opens on the new pages in the whole window"
  - "A build that is ready or needs somebody raises one notification"
amends: [{"target":"d364ce64-0c5a-4c60-b99c-91094a43d2c1","delta":"modified","summary":"Lets the desktop app open the new pages in place of the dashboard","criteria":{"add":[{"id":"desktop-new-look","text":"A setting, off by default, opens each project on its own server's plain-language pages in the whole window; with it off the app is as it was."}]},"proposed":"A local desktop application hosts the hub-served dashboard unchanged, or a project's plain-language pages when the new look is on, and adds a machine-wide workspace around it: every registered repository and worktree, and a read-only monitor of running, failed, stalled and queued agent runs, without becoming a second scheduler or PRD store.","base":"129108a9c983ebd20053f52e11241376406d2156bafbe981427808a874239898"}]
priority: "high"
source: "ndx-capture"
---
