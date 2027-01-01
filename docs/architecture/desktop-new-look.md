# Desktop New Look

The decisions behind the simplified desktop pages: how they are put together,
and what every page and every answer has to keep to. Where a task or a design
note says something else, this page wins.

The pages are a preview. The desktop app opens them when "New look (preview)"
is on in the View menu. It is off by default, and the dashboard is unchanged.

## The parts

| Part | What it does |
|------|--------------|
| `packages/app` (`@n-dx/app`, private, never published) | The pages: Vite, React and Graview, set up like `packages/graview-face`. It imports no `@n-dx/*` package. Its Graview store is filled from the server's answer, and the pages read only that store |
| `packages/web/src/server/app/` | `GET /api/app/state`, which only reads, and `POST /api/app/act/<name>` |
| `packages/desktop` | Opens `/p/<id>/app/` in its window, and notifies when a build is ready or needs somebody |

The web package's build copies the built pages into its own output and the
server answers them at `/app/`. So installing n-dx pulls in no React and no
Graview, and `@n-dx/web` has no runtime dependency on `@n-dx/app`.

## The contract

What goes between the server and the pages is
`packages/web/src/shared/app-contract.ts`. `packages/app/src/contract.ts` is a
copy of it, because the pages import no `@n-dx/*` package. Both change in the
same commit, and `tests/unit/app-contract-parity.test.js` holds them together.
`packages/app/tests/fixtures/state.json` is a whole answer in that shape, for a
made-up project.

An act that is not built yet is not in the answer's `can`, and its button is
not drawn.

## Rules for every page and every answer

1. **Say nothing the records don't show.** A field nobody can fill is left out,
   and the page does without it. What could not be read goes in `gaps`, and the
   page says so. No sample names and no guessed percentages.
2. **"A test checks this" needs a recorded passing test for that very line.**
   Every other line is the person's to check.
3. **Usage is a share of the plan, never dollars.** When the share is not known,
   nothing is said about it.
4. **n-dx does not publish.** Never say whether customers can see a change. Say
   where it is: only on this computer, or on the project's shared copy.
5. **Nothing is lost.** Undo adds a commit that takes the change out. It never
   rewrites history and never touches work that is not in a commit. When it
   can't be done cleanly it is refused, and the folder stays as it was.
6. **Every refusal has a way on**, in plain words, with no command in it.
7. **Plain American English.** Never "zone", "epic", "change record", "PRD",
   "worktree", "hench", "rex" or "sourcevision" in what a person reads.
8. **Styles only through Graview's theme tokens**, in the dark and the light
   scheme. AA contrast in both, sizes in `rem`, reduced motion respected,
   everything reachable with the keyboard, one `main` and one `h1` on a page.
9. **Quick review in its own words:** "Reviewing. Three fresh reviewers read the
   change." with the real number, "Fixing what they found", "Testing the fix",
   "Checking the fix"; outcomes "fixed", "left for later", "not worth fixing".
   When the fix was undone: "The fix was undone. The change itself is as it
   was." When nobody checked it: "Kept, but nobody checked the fix." How many
   reviewers agreed is never shown as a sign that they are right.

## Left out for now

Sending work to a teammate, first-time setup, cleaning up this computer,
changing the AI in the middle of a build, and publishing.

## See also

- [Architecture Overview](overview.md): the tiers these packages sit in
- [Graview Projection](graview-projection.md): the other face drawn with Graview
- [Web Server](web-server.md): sessions, and how the server is reached
