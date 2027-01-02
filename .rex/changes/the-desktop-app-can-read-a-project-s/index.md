---
id: "b135d705-d843-4590-bc78-04f18b910200"
type: "change"
title: "The desktop app can read a project's plan, builds and results in one answer"
slug: "the-desktop-app-can-read-a-project-s"
summary: "The server gathers what the new desktop pages show (requests, builds, results, usage, code health, this computer) from the project's real records, in the words those pages use."
intent: "The simplified desktop app needs one answer that says everything its pages show. This change adds `GET /api/app/state` to the project's server. It only reads. How it is built, and the rules every page and answer keeps to: `docs/architecture/desktop-new-look.md`. Read it first; it wins over any design note. What goes between server and pages: `packages/web/src/shared/app-contract.ts`, which this change's first task writes. The look and the words of the pages come from the prototype Ryan reviewed page by page, `mockups/ndx-graview-desktop/` on the branch `feat/ui-ux-prototype-refinement-fa4275`; its README says why each page is as it is."
acceptanceCriteria:
  - "One request answers with every kind of record the pages draw, from the project's own files"
  - "Nothing in the answer is a sample or a guess; what could not be read is listed under gaps"
  - "An unchanged project answers 304"
  - "The dashboard and every existing route behave as before"
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "high"
source: "ndx-capture"
---
