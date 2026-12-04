---
id: "84170962-6fdf-44a6-86fc-c8c41e816b4c"
type: "change"
title: "Prepare task: Review model choices follow the reviewer vendor in pair review"
slug: "prepare-task-review-model-choices"
summary: "When you set up a pair review in the Prepare task dialog and pick a different vendor to do the reviewing, the Review model list still offers only the worker vendor's models. This makes the list show the reviewer vendor's models, so you can pick a model the reviewer can actually run."
intent: "In the Prepare task modal, with Review mode `pair` and a Reviewer vendor chosen, the Review model select is built from the worker vendor's model list (`modelChoices(prep, reviewModel)` in `packages/web/src/viewer/components/prepare-task-modal.ts`), and its \"Vendor default\" option is the worker vendor's default reviewer (`prep.resolved.reviewModel.vendorDefault`). The save path already pins the chosen model under the reviewer vendor (`reviewModels[reviewVendor]` in `prepare-task-model.ts`), so a pair review with a different vendor can only save a model id that vendor does not have. The prep response probably needs to carry model choices and the default reviewer per reviewer vendor."
acceptanceCriteria:
  - "With Review mode `pair` and a Reviewer vendor that differs from the worker vendor, the Review model select lists that reviewer vendor's models and none that belong only to the worker vendor."
  - "The \"Vendor default\" option names the reviewer vendor's default review model."
  - "Changing the Reviewer vendor updates the Review model options at once, and a selected model the new vendor does not offer is reset to that vendor's default rather than kept."
  - "With Review mode `self`, or `pair` with no Reviewer vendor set, the Review model options are the worker vendor's, as today."
  - "A pair review saved from the modal stores a review model pin that belongs to the chosen reviewer vendor."
  - "A saved review model pin for the reviewer vendor is shown as selected when the modal reopens."
touches:
  - "6eb227af-ffb2-4f39-8f62-d4afbad09a57"
priority: "medium"
tags:
  - "web"
  - "prepare-task"
  - "review"
source: "ndx-capture"
---
