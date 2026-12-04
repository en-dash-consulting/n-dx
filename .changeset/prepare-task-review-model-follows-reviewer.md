---
"@n-dx/web": patch
---

The Prepare task dialog's `Review model` list now shows the pair reviewer vendor's models, not the worker's, and updates when you change `Reviewer vendor`.

Before, a pair review with another vendor offered only the worker vendor's models, and the dashboard refused a reviewer-vendor model as "not in the catalog". Now the list, its `Vendor default` entry and the model shown follow whoever reviews: the reviewer vendor in `Pair` mode, the worker's vendor in `Self` mode. Changing the review mode or the reviewer vendor resets a review model chosen for the previous reviewer.

Save pins a chosen review model under the reviewer's vendor (`reviewModels.<reviewer>`); it used to pin it under the worker's. Starting a run and saving both check a pair review's model against the reviewer vendor's catalog. `GET /api/hench/prep/:taskId` gains a `reviewers` map with each reviewer vendor's models and review defaults.
