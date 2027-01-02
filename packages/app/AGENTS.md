## @n-dx/app: the simplified desktop pages

A Vite, React and Graview app. It is private and never published: its build is
static files that `@n-dx/web` copies into `dist/app/` and serves at `/app/`,
through the hub at `/p/<id>/app/`, and for another copy of a project at
`…/w/<key>/app/`. Installing n-dx therefore pulls neither React nor
`@graview/*`. Web's devDependency on this package is only what builds it first.

- **It imports no `@n-dx/*` package.** What it knows about a project arrives as
  data. `src/contract.ts` is an exact copy of the server's
  `packages/web/src/shared/app-contract.ts`; change both in one commit and say
  so (`tests/unit/app-contract-parity.test.js`).
- **Records go server answer → store → `src/ui/model.ts` → page.** No page
  reads the store itself. A sentence said on two pages is in `src/ui/words.ts`.
- **What the server composes must fit `src/domain/schema.ts`**, with no field or
  link the pages don't declare (`tests/unit/app-state-fits-pages.test.js`).
- **Only an answer changes the store.** `src/source/live.ts` reads the answer
  over and over while the page can be seen and puts each one in whole. Our
  policy refuses every other write.
- **Other projects come from the hub alone** (`src/source/hub.ts`), asked at the
  site's root: a name, a state and what waits in its queue. Say no more of them.
- **An act is an `ActButton`** (`src/ui/act-button.tsx`). It sends the act, says
  it is on its way, and says a refusal with its ways on. What the act did
  arrives with the next answer; never change the page ahead of it. A way on is sent
  with its own `args`, which can be about another request, and its `note` stands
  beside its button. A button that goes away leaves the keyboard on the page's heading
  (`useKeyboardStays`).
- **A refusal of `save` or `ask-tweak` with an `id` was saved**, and only its build
  didn't start. `useAct` takes it as done (`unbuilt`): the words are let go of, and why
  is said on `/requests/<id>` (`waitsOn`). Without an `id` nothing was saved.
- **What somebody typed is kept until it is saved or they discard it**
  (`src/ui/unsaved.ts`, stored by `kept.ts`), with what was read from it: a
  reading is a model call. A save writes down the pieces it sent, and only those
  are let go of. A discard can be taken back while the page is open. A new thing
  to type in is a new piece there, never a state of its own. A piece that goes along
  to other words counts there and no longer where it came from. A page that is open
  is not swapped by what happens elsewhere, and a panel with typed words in it is not
  taken away.
- **What is on its way belongs to the entry** (`src/ui/on-its-way.ts`): give an
  `ActButton` its `entry` and `slot`, and make its fields read-only meanwhile. One
  that saves has its `words` too: the same words are saved one time at once.
- **Undo and Put it back are in `src/ui/undo.tsx`**, with the question before a kept
  change comes out. `useAct` says in the corner what an act set aside (`tookOut`), with
  the way back until it is answered.
- **A stopped build can leave its work in the folder** (`isLeft`): `stoppedLine` in
  `build.ts` says so everywhere, "Set it aside" is in `stopped.tsx`, and nothing calls
  it set aside. One that failed can too: `setsAside` is true of both, and only the flag
  goes, so the corner says nothing.
- **The person's own files that a build changed** (`filesKept`) are in `own-files.tsx`.
  `troubleWhy` without `trouble` is about them alone: nothing is wrong then. A page with
  that panel says the rest from `besideOwn(r)`, so why is said once.
- **Files somebody added are saved** by `SaveFiles` (`save-files.tsx`): inside a refusal
  that has `canSave`, and in `not-saved.tsx` for a request's `toSave`. Choose none of
  several for the person, and never call a file the AI mentioned the reason. That it
  was done is said in the button's place (`told` in `on-its-way.ts`), until the next press.
- **What a request still lacks is in `src/ui/settle.ts`** and settled on `/ask/<id>`.
- **`tests/fake/server.ts` answers `pnpm dev` and the tests**, with
  `src/domain/acts.ts` and the invented project of `src/source/fixture.ts`.
  `main.tsx` loads it in a branch Vite drops from a build;
  `tests/built-site.test.ts` reads the built files to be sure.
- **`/trust` allows only what it showed** (`src/source/trust.ts`): the digest or
  the token that was on the page goes along, and nothing but a press of its button
  sends it. What a finding means is in `src/ui/trust-lines.ts`; a code that isn't
  there is still said. What the project wrote goes through `asText`. Never show the
  `error` or `hint` of those routes.
- **A page is opened in a browser**: when it gets its route in
  `src/ui/pages.tsx`, add it to `scripts/browser/pages.ts`
  (`tests/browser-check.test.ts`). `pnpm --filter @n-dx/app browser`, run by
  ci.yml's `app-browser` job, opens them all.
- **No absolute address.** Vite's `base` is `./`, the server points the page's
  links up to where it is mounted, and `src/base.ts` reads the router's base
  from the address. Router pieces come from `@graview/pages`; never add
  `react-router`.
- **In n-dx Desktop the top bar is the window's title bar** (`src/frame.ts`):
  whatever can be pressed on it must be `no-drag` in `frame.css`. Whatever lies
  over the page counts in the shell's `useCovered` and gives way in `uncover`,
  or the page's notifications are held back.
- **`src/ui/drop-in/` is Jeremy's file as he wrote it.** A newer one replaces it
  whole, with the one line marked "n-dx".

## Rules for every page

1. **Never say something the records don't show.** A field nobody can fill is
   left out and the page does without it: no sample names, no guessed
   percentages. What could not be read is in the answer's `gaps`, and the page
   says so. An empty list never reads as good news when it could not be read.
2. **"A test checks this" needs a recorded passing test for that line.** Every
   other line is the person's to check.
3. **Usage is a share of the plan, never dollars.** When the share is not known,
   say nothing about it.
4. **n-dx does not publish.** Never say customers can or cannot see a change.
   Say where it is: only on this computer, or on the project's shared copy.
5. **Nothing is lost.** Undo adds a commit that takes the change out. When it
   can't be done cleanly, it is refused and the folder is as it was.
6. **Every refusal has a way on**, in plain words, with no command in it.
7. **A button for an act that is not in `can` is not drawn.**
8. Plain American English, sentence case, no em dashes. Never "zone", "epic",
   "change record", "PRD", "worktree", "hench", "rex" or "sourcevision" in what
   a person reads (`tests/window.test.tsx`).
9. Styles only through Graview's theme tokens; dark by default, light works.
   Text contrast AA in both, sizes in rem, reduced motion respected, everything
   reachable with the keyboard, one `main` and one `h1` on a page.
10. Quick review's words: "Quick review"; "Reviewing. Three fresh reviewers read
    the change." (the real number); "Fixing what they found"; "Testing the fix";
    "Checking the fix"; outcomes "fixed", "left for later", "not worth fixing";
    "The fix was undone. The change itself is as it was."; "Kept, but nobody
    checked the fix." Never show how many reviewers agreed as a sign of truth.

## Code

No line over 140 characters, no file over about 400 lines, one component per
idea, comments that say why. Tests are named for the claim they hold.

Left out on purpose, for now: sending work to a teammate, first-time setup,
cleaning up this computer, changing the AI in the middle of a build, publishing.
Their acts are not in the contract and their buttons are not drawn.
