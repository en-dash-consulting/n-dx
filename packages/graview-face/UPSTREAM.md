# Upstream

Framework behaviour this product works around, each with the item it was
captured as in graview's PRD (`../../../graview/.ndx/rex/prd_tree` from this
package, under the
"Graview — spatial context-graph framework" epic). Remove the workaround
when the item closes.

Graview 0.1.22 closed the rows that stood here for the preview (`graview
preview` and `graview shots` draw a document with no product), per-kind
wording on a shared relation (`under` now reads in each kind's words), a
list's sort by a choice field over a shared relation (the change page's tasks
sort by `choices`), and a record page's budget (`resolveFor` reads a page
under a page's budget). Graview 0.1.24 closed the row for `mcpClient`
reading the last `data:` line of an event stream: it now reads the reply
whose JSON-RPC id is its request's, and throws when there is none. What
remains:

| # | What | Workaround here | Item |
|---|------|-----------------|------|
| 3 | A `timeline` lays spans out in numbers, so it never drew runs, which span dates; Graview 0.1.63 says so (`lens-cannot-draw`). | Runs are a `calendar`, "When runs ran", spanning `startedAt` to `finishedAt`. | — (declaration choice, not a framework defect) |
| 4 | `brand.typography` takes a face name from a fixed list, not a CSS stack. | Manrope / Inter / JetBrains Mono, loaded in index.html. | — |
| 5 | Graview 0.2.18 folds a `message` kind into every app for its rooms, and the pages route a Messages list and record for it even with chat off (`chat: false`). n-dx keeps no rooms. | `declaredKinds` (src/model/graph.ts) leaves framework kinds (`isFrameworkKind`) out of the rail and the registry, which answers their list and record addresses with the not-found page (`tests/places.test.ts`). | — |
