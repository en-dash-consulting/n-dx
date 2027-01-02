---
id: "d03e8813-8014-4684-b0da-ef3d61698baf"
type: "change"
title: "New desktop pages show a real project the way a newcomer reads it"
slug: "new-desktop-pages-show-a-real-project"
summary: "The redesigned pages (home, about, pending work, building, health, usage, this computer), built on Graview and filled from the project's real records."
intent: "Builds the pages of the reviewed prototype as a private package, `@n-dx/app`, served by the project's own server at `/app/`. Nothing links to it from the dashboard; the desktop app opens it in a later change. How it is built, and the rules every page and answer keeps to: `docs/architecture/desktop-new-look.md`. Read it first; it wins over any design note. What goes between server and pages: `packages/web/src/shared/app-contract.ts`, which the change before this one adds, and its copy `packages/app/src/contract.ts`. The look and the words of the pages come from the prototype Ryan reviewed page by page, `mockups/ndx-graview-desktop/` on the branch `feat/ui-ux-prototype-refinement-fa4275`; its README says why each page is as it is."
acceptanceCriteria:
  - "Opening /app/ on a real project draws every page from its records, with no sample data in the build"
  - "A page whose records are missing says what is missing"
  - "Every page passes the accessibility check in dark and light"
  - "Installing n-dx pulls in no React or Graview package"
  - "The dashboard is unchanged"
amends: [{"target":"6cd695b8-4c46-4809-9511-7941ed6cc84e","delta":"added","summary":"Adds the new desktop pages, built on Graview, over a project's real records","criteria":{"add":[{"id":"pages-real-records","text":"Every page draws from the project's own records and says so when a record cannot be read; nothing is a sample or a guess."},{"id":"pages-plain-words","text":"Text a person reads names no command, file path or internal term, and shows usage as a share of the plan."},{"id":"pages-no-react-in-install","text":"Installing n-dx pulls in no React or Graview package; the pages ship built."}]},"proposed":"The desktop app can show a project through a small set of plain-language pages (home, about, pending work, building, result, health, usage, this computer) that draw only what the project's records hold.","under":"4d62fa6c-ad0d-4e1e-91f8-c2f1ebe696e7","title":"Plain-language desktop pages","type":"capability"}]
priority: "high"
source: "ndx-capture"
---
