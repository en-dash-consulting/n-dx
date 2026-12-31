# n-dx on Graview: the simplified desktop, as a working app

The simplified n-dx desktop UI, rebuilt on Graview 0.4.14. Every page draws
from one typed graph through a real store, so asking, building, trying,
keeping, undoing and cleaning up all change the same data. Nothing here
touches a real project: the shop is sample data and the AI is simulated.

The reference is the earlier HTML prototype,
`mockups/ndx-simple-desktop/index.html` on `feat/ndx-journey-simplification-f41561`.

## Run it

```sh
pnpm install
pnpm dev            # http://127.0.0.1:5710/
```

The purple bar at the top belongs to the prototype, not the product. Its menu
opens any of the 98 moments worth looking at.

| Address | What it does |
|---|---|
| `?scene=12` | Opens a moment with its data in place |
| `?theme=light` | Light instead of dark |
| `?bare=1` | Hides the purple prototype bar, for screenshots |
| `?pace=4` | Plays builds four times as fast |
| `?project=sample` | Opens the practice shop as its own project |
| `/welcome?scene=1` | The first visit, with nothing set up yet |

Reloading starts the sample shop over.

## Check it

```sh
pnpm typecheck && pnpm test
pnpm check          # Graview's own check of the declaration
pnpm build
```

## Where things are

| Path | What it holds |
|---|---|
| `src/domain/` | Kinds, acts, who may do what, brand. No React |
| `src/data/` | The sample shop, the Guide's words, the 98 moments |
| `src/data/projects.ts`, `src/domain/setup.ts` | The three ways in, and what setting up a project writes down |
| `src/ui/welcome.tsx`, `first-change.tsx` | The first visit, and the line that leads to a first kept result |
| `src/ui/ask.tsx`, `src/data/reading.ts` | Between asking and building, and what is noticed first |
| `src/data/asks.ts`, `src/data/words.ts` | What each kind of request is understood as, and the one question asked when it isn't |
| `src/ui/undo.tsx` | Taking a change out, putting it back, and the message that stays in the corner |
| `src/ui/teammate.tsx` | A teammate's first look at a project somebody else set up |
| `src/ui/sent.tsx` | A change a teammate sent, and what they hear back |
| `src/ui/shell.tsx` | Window, sidebar, status bar, notices |
| `src/ui/pages-*.tsx` | The pages |
| `src/ui/product-map.tsx`, `code-map.tsx`, `drawings.tsx` | The pictures |
| `src/ui/shop-preview.tsx` | The bakery site you try results in |
| `src/ui/stages.tsx` | The working page: the scene, the five stages, the steps |
| `src/ui/sketch.tsx` | The small picture of a request that is not built yet: gray is there today, color is new. `src/data/sketches.ts` picks the layout and the words |
| `src/domain/usage.ts`, `src/ui/usage.tsx` | The week's plan: who used what, each project's limit, and what stops when one is reached |
| `src/ui/changes.tsx` | What changed and when, each change where it landed on the product map |
| `src/ui/story.tsx` | How a result came together, in five short sentences said from its records |
| `src/ui/rex/` | Rex in 3D, from the logo's own pixels, and one scene for each stage |
| `src/data/building.ts` | What happens inside a step, written out |
| `src/ui/builder.ts` | The simulated AI |

`src/domain/policy.ts` lets the AI report progress, its reviews and its own finished steps.
Only a person can ask, keep, undo or clean up, and the store enforces it.

The lists and records behind "Open the record" and "How n-dx keeps
track of this" are Graview's own pages, derived from the declaration.

## Stage icons

The Ideas, Building and Done icons are Jeremy's `<stage-icon>`, in
`src/ui/drop-in/stage-icon.js`. One line is changed and marked "n-dx": without
it, the tops of the icons are cut off on a screen that is not Retina. To take a
newer version, replace the file and keep that line; a test says if it is gone.
In the light theme only, `src/ui/stage-icon.tsx` gives his bulb a deeper orange.
Where a computer has no WebGL2, simpler drawings of the same three show instead.

## The first visit

One step is open at a time: connect an AI, choose a project, make a first
change. Until somebody keeps a result in a project, a line at the top of every
page says where they are and what to do next. It is read from the records, so
it is right after a reload, and it never comes back once a first result is kept.

What the real app does not have yet, and this page assumes:

- A practice project. n-dx has none today.
- A sign-in button. `claude auth login` exists, so the app could start it.
- Reading a folder, turning on save points and asking for trust as one step.
- A first change that is quick. Real steps take about three and a half minutes
  each, so the page says how long to expect.

The folder window, the download and the sign-in are stand-ins here.

## A teammate's first look

Choosing a folder that somebody already set up says so, and opens it without
setting anything up again. The first page answers four questions in order: what
is this, where do I start, who has what, and what changed. It stays until they
start on something. A kept result is in their copy only, until they send it.

What travels with the folder is what n-dx commits today: the plan, the analysis
and every kept change. What stays behind is builds under way, reviews, test
results, usage and leftovers.

What the real app does not have yet, and this page assumes:

- Seeing that a folder is already set up, and opening one from a link.
- Knowing who has what across computers. A claim covers one computer. Today only
  a pushed status or an assignee reaches another person.
- Saving an item for somebody, with their name on it.
- Sending a kept result to a teammate. Today that is a pull request made by hand.

## Between asking and building

A mix-up costs nothing here and a whole build later, so the page has one job:
let somebody see in a few seconds whether they were understood. Their words, then
what n-dx would do, then a picture and the list it will be checked against. If
there is a question, the answer changes the picture and adds a line to the list,
so they can see it was heard. Build now is always in sight, with what it costs.

Sometimes there is nothing sensible to build yet, and then there is no Build now:

- Too little to go on ("make it better"): it asks how, and offers what is waiting.
- Several things in one sentence: each on its own, in the order they can be built.
- Already there: it says so and links to it. "It's something else" overrules that.

Saved ideas land at the top of Pending work, so they can be seen to have arrived.

`src/data/reading.ts` decides which of these it is from a list of topics. In n-dx
a model would. What n-dx has today: finding a likely repeat (smart add), splitting
work that is too big, choosing where it belongs, and a preview before anything is
added. What the real app does not have yet, and this page assumes:

- Clarifying questions here. They exist only in the terminal, for a new project.
- Answers that change what gets checked.
- A sentence with several things in it shown as several, before it is saved.
- The sketch.

When a request says too little to picture the end, the page asks one question,
"What would be different when it's done?", and never repeats the words back as if
they were a plan. A question is answered, not built. Asking for the same thing
with a different outcome (a second new price) is a new request, not a repeat.

## A result, and taking it out again

A result says only what its records can show:

- The list agreed before the build comes first. A line has a tick from a test, or
  it is the person's own to check. "All checks passed" is said only when every
  line was a test's.
- Keep it says where the change will be. It never says that customers can see it,
  because n-dx publishes nothing.
- "How to check it" is left out when there is nothing particular to try.

Undoing something kept asks first and says what comes out. Stopping a build does
not ask, because nothing is lost: it can carry on from the step it was at. Either
one can be put back: a message stays in the corner, and the change waits under
Set aside in Pending work. Correcting what n-dx says about the project changes its
description only, never the code, and can be taken back too.

What the real app does not have yet, and this page assumes:

- Knowing which agreed line a test covers. `rex verify_criteria` maps lines to
  tests; only a line with a test that passed may be ticked.
- Undo. It has to add a commit that takes the change out, never rewrite history,
  and refuse with a reason when a later change builds on this one, when unsaved
  work touches the same files, or while a build is running.
- Putting a change back after it was taken out, under the same rules.
- Corrections that edit the product description, and a part marked as not there.
- A model that reads the request. Here a list of topics stands in for it.

## A change a teammate sent

It comes first under Needs you, because somebody is waiting to hear. The page
says whether it fits before it says what you can do, and nothing of theirs runs
on this computer until Try it is pressed. Try it opens a separate copy and runs
the tests with it in. Then there are three answers: add it for everybody, ask
for a change, or leave it out. If it changes the same place as something of
yours, the two are fitted together first.

The teammate hears back in the same words. Added and left out are said once on
their Home. A change asked for is under their Needs you, with one button.

"Prototype: see what Sam sees" opens the same change on the other computer.

What n-dx can already tell: whether a branch would conflict, and with which
other local branch (branch health), and the state of its pull request when
GitHub reads are on. What the real app does not have yet, and this page assumes:

- Being told that a teammate sent something.
- Trying somebody else's branch in a separate copy, with the tests run there.
- Add, ask for a change and leave out. Today those are merging, requesting
  changes and closing the pull request, all on GitHub.
- Fitting two changes together. Today a person resolves a conflict in source.
- Saying in advance what a branch would newly let the AI run. Today n-dx asks
  for trust again after it is checked out.
- A summary of the reviews that travels with the change. They stay on the
  computer that ran them.

## The working page

Every step goes through the same five stages, in the order a task goes through
under `ndx work`: Look, Build, Review, Test, Save. Review follows the quick
review in pull request 1274: three reviewers at once, one fix, a check of the
fix, then the second opinion.

What means something in a scene comes from the records: how much is built,
which drills are done, which bricks are problems, how many lamps are lit. The
rest is only movement, and it stops for anybody who asked for less motion.

What the page never claims, because n-dx cannot know it or it would mislead:

- Which reviewer is done, or what one raised, before all of them are back.
- Which problem is being fixed. One session takes them all and answers once.
- That something raised is real, or that nothing raised means nothing is wrong.
  Reviewers can agree and still be mistaken.

To know before this is built for real:

- The third pull request of the quick review records `stage` while it works
  (`reviewing`, `fixing`, `testing`, `checking`), and every reviewer, finding and
  fix on the run. The other stages come from the run's own events.
- `left for you` is n-dx's `deferred`, and `not a problem` is its `dropped`.
- A fix can be undone, or kept without anybody checking it. The page says which.
