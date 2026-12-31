---
id: "429b2683-cbca-4dbd-973b-45f851b46e8f"
type: "task"
title: "Open the built pages in a browser on every change"
slug: "open-the-built-pages-in-a-browser-on"
summary: "An automated check opens the finished pages in a real browser, so a page that breaks is caught before it ships."
description: "`packages/app/scripts/browser-check.mjs`, modelled on `packages/graview-face/scripts/browser-check.mjs`, run by `pnpm --filter @n-dx/app browser`: serve the built site over the fake server and open every page in Chromium at 1360x900 and 930x700, in dark and in light. Playwright and axe-core are devDependencies of the package already.\n\n**It fails on**, with the page, the size and the look named: an uncaught page error or a console error; a request that failed; sideways scrolling of the page or of its `main`; not exactly one visible `main` and one `h1`; an axe-core violation; a visible control that Tab never reaches; a page whose main area is empty.\n\n**The pages** are the ones that are drawn today: Home, About, a part, What changed, Pending work, a request, Builds, a build, Project health with and without a group picked, Usage, This computer, and Find and the Guide opened over Home. They are one list in the script. A unit test holds it to the routes of `src/ui/pages.tsx`: a drawn page that is not in the list fails it, and so does a name in the list that is no route. Ask, the result and `/trust` only have a title so far; their tasks add them.\n\n**The walks**, with the keyboard alone:\n\n- From Home, open a request, and a build from Builds.\n- Press an act that is refused (`server.replies` of the fake server): the reason stands where the button was, and its way on leads to the page it names.\n- The server goes away (`server.down`) and comes back: the page says so, keeps what it shows, and the sentence is gone afterwards. Its failed requests are expected and are not counted there.\n\n**The fake server** is `tests/fake/server.ts`, with the fixture's answer. Don't write a second one: it is TypeScript with `.js` specifiers, so load it through Vite's `ssrLoadModule` and hand the browser's requests to its `fetch`. The site is served under `/p/<id>/app/`, as through the hub, since an address that is not relative shows only there. Pages move: check with reduced motion on, and open the build page once with it off, for page errors.\n\n**CI**: a job in `ci.yml` beside `face-browser`, with the same label rule and the same pinned actions, and only when `packages/app` or the contract changed, if the workflow has a way to ask that already; if it has none, run it as `face-browser` runs. The workflow tests stay green.\n\n**In the run's sandbox Chromium may not start.** Then say so plainly and do not claim that the check passed: it is run outside afterwards. What needs no browser is tested without one: the list against the routes, how a problem is worded, and the exit code with a problem.\n\n**Which browser**: Playwright's own Chromium. With `NDX_APP_BROWSER` set to a path, start that one instead, so a computer that has another version needs no download. Never install or download one from the script.\n\nNo line over 140 characters, no file over about 400 lines. `packages/app/README.md` says how to run it."
acceptanceCriteria:
  - "pnpm --filter @n-dx/app browser opens every drawn page at both sizes and in both looks, and fails on any of the listed problems, naming the page, the size and the look"
  - "A drawn page that is missing from the script's list fails a unit test"
  - "A deliberately broken page makes the check fail, shown once in the run's notes, or said plainly to be not run when no browser starts in the sandbox"
  - "The keyboard walks cover opening a request and a build, a refusal with its way on, and the server going away and coming back"
  - "The CI job follows the repository's stack-aware and label rules and passes the workflow tests"
priority: "medium"
source: "ndx-capture"
blockedBy:
  - "c68a62c5-4673-4bb9-8699-0dca02180688"
  - "0ed33e36-dd85-47c2-b1ea-6e14ba3856ec"
  - "e710e894-8b1e-4f80-a0a8-0e76d2a8db93"
  - "02f425fb-8b6f-4b4d-9fa9-12b3b8f7a10c"
---
