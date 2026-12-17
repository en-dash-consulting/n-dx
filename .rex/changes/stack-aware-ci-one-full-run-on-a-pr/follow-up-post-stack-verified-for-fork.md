---
id: "ec1e9502-168e-4ee0-8543-4d493b289e06"
type: "task"
title: "Follow-up: post stack-verified for fork PRs from a workflow_run workflow that runs no PR code"
slug: "follow-up-post-stack-verified-for-fork"
shortTitle: "Follow-up: stack-verified for fork PRs"
summary: "Outside contributors' PRs cannot receive the new check today, because their CI token is read-only. This follow-up would post it from a separate, trusted workflow so fork PRs don't need a maintainer workaround."
description: "GITHUB_TOKEN is read-only on fork PRs, so Mark stack verified cannot post there. Option: a workflow on `workflow_run: workflows: [CI], types: [completed]` runs in the base repository's context with a write token, checks out nothing, and posts stack-verified on `workflow_run.head_sha` when the run concluded success for a ci:run labeled pull_request event. Note `workflow_run.pull_requests` is empty for fork PRs, so find the PR by head sha and repository. Must never check out or execute PR code (the classic workflow_run / pull_request_target pitfall). Decide first whether fork PRs are frequent enough to justify it; until then the documented path is a maintainer push of the fork branch to a same-repo branch."
acceptanceCriteria:
  - "A green ci:run on a fork PR results in stack-verified on its head commit, posted by a workflow that checks out and runs no PR code"
  - "A policy test pins the no-checkout, env-only rule for that workflow"
priority: "low"
tags:
  - "ci"
  - "stacked-prs"
  - "forks"
  - "follow-up"
blockedBy:
  - "b585129c-1a92-4462-aeb9-90baa29b15c7"
---
