---
id: "8da92e42-1206-4f7e-b30d-42967fb9815c"
type: "task"
title: "Move RepoIdentity's doc comment back above RepoIdentity"
slug: "move-repoidentity-s-doc-comment-back"
description: "In packages/sourcevision/src/schema/v1.ts:172-185, RepoIdentity's JSDoc now sits directly above the new PackRun interface, so TypeScript attaches it to PackRun: RepoIdentity loses its doc and PackRun has two."
acceptanceCriteria:
  - "RepoIdentity and PackRun each carry only their own doc comment"
priority: "low"
source: "ndx-adversarial-review"
---
