/**
 * Command-specific help content for the hench CLI.
 *
 * Each command has a dedicated help definition that includes:
 *   - Synopsis / usage pattern
 *   - Relevant flags only
 *   - 2–3 practical examples
 *
 * Uses the shared formatHelp() from @n-dx/llm-client for consistent
 * presentation with semantic color coding across all n-dx packages.
 *
 * @module hench/cli/help
 */

import { formatHelp } from "../prd/llm-gateway.js";
import type { HelpDefinition } from "../prd/llm-gateway.js";

/** Map of command name → help definition. */
const COMMAND_DEFS: Record<string, HelpDefinition> = {
  init: {
    tool: "hench",
    command: "init",
    summary: "create .hench/ with default configuration",
    usage: "hench init [dir]",
    description:
      "Sets up .hench/ with config.json and a runs/ directory. If .hench/\n" +
      "already exists, reports it and skips.",
    examples: [
      { command: "hench init", description: "Initialize in current directory" },
      { command: "hench init ./my-project", description: "Initialize in a specific directory" },
    ],
    related: ["run", "config"],
  },
  run: {
    tool: "hench",
    command: "run",
    summary: "execute a task from the Rex PRD",
    usage: "hench run [options] [dir]",
    description:
      "Picks the next actionable task from the PRD (or a specific one via --task),\n" +
      "builds a brief, and runs an autonomous agent loop using Claude. The agent\n" +
      "can read/write files, run commands, and update task status.",
    options: [
      { flag: "--task=<id>", description: "Target a specific Rex task or a change that runs as one task, by ID" },
      { flag: "--epic=<id|title>", description: "Only consider tasks within the specified epic" },
      { flag: "--epic-by-epic", description: "Process epics sequentially, advancing when done" },
      { flag: "--mine", description: "Only pick tasks whose assignee matches the current user (resolved from git identity, like lastModifiedBy). Filters both autoselection and the interactive menu; an explicit --task bypasses it. Refused with --epic-by-epic, which cannot filter by assignee." },
      { flag: "--tags=<a,b>", description: "Only pick tasks carrying at least one of these tags" },
      { flag: "--auto", description: "Skip interactive selection, autoselect by priority" },
      { flag: "--iterations=<n>", description: "Run multiple tasks sequentially (e.g. --iterations=5)" },
      { flag: "--loop", description: "Run continuously until all tasks complete or Ctrl+C" },
      { flag: "--loop-pause=<ms>", description: "Pause between loop iterations (default: config value)" },
      { flag: "--priority=<level>", description: "Override task scheduling priority (critical|high|medium|low)" },
      { flag: "--reset-deferred", description: "Reset all deferred/failing tasks to pending before running; with --task, only that task and what it is part of" },
      { flag: "--dry-run", description: "Print the task brief without calling Claude" },
      { flag: "--resolve", description: "With --task: print the settings the run would use, where each came from, and why it would refuse, as JSON. Runs nothing (see below)" },
      { flag: "--plan-queue", description: "Print tracks of ready tasks that can run side by side, each with its command, and why every other ready task is left out. Advisory: runs nothing (see below)" },
      { flag: "--require-unblocked", description: "With --task: refuse to start the task while any of its blockers is not completed (an explicit --task otherwise ignores blockers). --plan-queue track commands pass it on each blocked step" },
      { flag: "--review", description: "Run an adversarial review pass after each task validates: fix must-fix findings in-session, capture the rest to the PRD" },
      { flag: "--review-mode=<off|self|pair>", description: "Who reviews: self (this vendor), pair (another vendor reviews, the executor fixes) or off. --review is self, --no-review is off; overrides a task's saved reviewMode" },
      { flag: "--reviewer=<claude|codex>", description: "The pair reviewer's vendor, over the task's saved reviewVendor and hench.review.vendor. Must differ from the executor's vendor; refused with --review or --no-review" },
      { flag: "--review-model=<model>", description: "Model for the review pass (default: the recommended reviewer for your vendor)" },
      { flag: "--review-optional", description: "Accept a best-effort review: warn instead of refusing the completion when the reviewer cannot start" },
      { flag: "--no-review", description: "No review pass for this run, even when the task saved review:true. Refused with --review, --review-model or --review-optional" },
      { flag: "--quick-review", description: "Experimental: run the quick review step for this run, over hench.quickReview.enabled. Fresh reviewers (hench.quickReview.reviews, default 3) read the validated diff, and one fresh session fixes their must-fix and should-fix findings. Needs the CLI provider; refused with --no-quick-review" },
      { flag: "--no-quick-review", description: "Experimental: no quick review for this run, even when hench.quickReview.enabled is true. Refused with --quick-review" },
      { flag: "--approve-diff", description: "Show proposed changes and prompt for approval (was --review before the review pass took that flag)" },
      { flag: "--max-turns=<n>", description: "Override max agent turns per task" },
      { flag: "--token-budget=<n>", description: "Cap total tokens per run (0 = unlimited)" },
      { flag: "--model=<model>", description: "Override the Claude model" },
      { flag: "--permission-mode=<mode>", description: "Claude permission posture: default | acceptEdits | bypassPermissions | plan (autonomous runs default to acceptEdits)" },
      { flag: "--queue-only", description: "Run only what is on the planned run queue (the dashboard's Queue panel): each autoselected task comes from the queue and the run ends when none of its items can run, never falling back to the PRD's own next task; a --task that is on the queue is taken off as it starts. The dashboard's Run button on the queue passes it" },
      { flag: "--allow-dirty", description: "Start with an uncommitted working tree: autonomous runs (--auto/--loop/--epic-by-epic) prompt to commit/stash/discard on a TTY and abort without one, and this flag also overrides hench.git.requireCleanTree and hench.git.checkpointThreshold escalation" },
      { flag: "--keep-unsaved", description: "Start over unsaved files without asking and leave them alone: the run commits none of them, and fails naming the file if one changed or was committed while it ran. A copy of each is kept on this computer until it is as it was at the end ('hench unsaved' puts one back). n-dx's planning files are committed first. For one run only; it cannot be saved on a task or in the settings" },
      { flag: "--skip-test-gate", description: "Skip the mandatory full test suite gate before commit for this invocation (persistent equivalent: hench.skipFullTestGate config)" },
      { flag: "--no-skip-test-gate", description: "Run the full test suite gate even when the task saved skipTestGate:true or hench.skipFullTestGate is set. Refused with --skip-test-gate" },
      { flag: "--accept-config-changes", description: "Take n-dx's own config files as reviewed when one changed after the last run ended and no n-dx command wrote it (the run is refused otherwise). `ndx config accept` does the same without starting a run" },
      { flag: "--fresh", description: "Discard the cached orientation session and orient again before forking task spawns (see hench.sessionStrategy)" },
    ],
    sections: [
      {
        title: "Adversarial review (--review)",
        content:
          "After a task's changes pass completion validation and before the\n" +
          "commit prompt, a reviewer attacks the change: it finds failures,\n" +
          "triages each for severity and necessity, fixes what must be fixed,\n" +
          "and captures the rest to the PRD. Fixes land in the same commit as\n" +
          "the work they repair.\n" +
          "\n" +
          "For the Claude CLI the reviewer resumes the session that did the\n" +
          "work, so it inherits what was tried and rejected — not just the diff.\n" +
          "Other vendors get a fresh reviewer seeded with the task context.\n" +
          "\n" +
          "Model: --review-model wins, then llm.<vendor>.reviewModel, then\n" +
          "llm.reviewModel, then the vendor default (claude: claude-opus-5-6).\n" +
          "The execution model is never inherited — pinning a cheap executor\n" +
          "must not silently downgrade the reviewer.\n" +
          "\n" +
          "Requires the CLI provider.\n" +
          "\n" +
          "--review is a gate. If no reviewer ever starts — a spawn failure, a\n" +
          "model the installed vendor CLI rejects, a vendor with no reviewer —\n" +
          "the run is refused rather than reported completed, because \"could not\n" +
          "review\" must not read as \"reviewed, found nothing\". The validated work\n" +
          "is left in the tree, the task returns to pending rather than deferred,\n" +
          "and the run does not count toward stuck-task detection: the usual cause\n" +
          "is a config line, not a defect in the task. Pass --review-optional to\n" +
          "downgrade that refusal to a warning.\n" +
          "\n" +
          "A reviewer that *did* run but lost its report only warns: the change\n" +
          "was attacked, and the task's own result stands.",
      },
      {
        title: "Pre-run commit gate",
        content:
          "When the only uncommitted files are n-dx's planning files (the PRD\n" +
          "folders under .rex/ or .ndx/rex/, and .n-dx.json or .ndx/config.json),\n" +
          "the gate commits exactly those as \"chore(prd): commit planning changes\n" +
          "before run\" and starts. Any other uncommitted file is handled as below,\n" +
          "and a refusal lists only those files. --allow-dirty skips the commit.\n" +
          "--keep-unsaved makes it also beside other uncommitted files, and\n" +
          "refuses while a merge, rebase, revert, cherry-pick or patch is under\n" +
          "way.\n" +
          "\n" +
          "The gate is size-aware: when uncommitted changes reach\n" +
          "hench.git.checkpointThreshold lines changed (default: 200, 0 disables),\n" +
          "the interactive prompt defaults to committing a checkpoint first. With\n" +
          "hench.git.requireCleanTree=true, dirty runs must commit or stop.\n" +
          "Precedence: --allow-dirty or --keep-unsaved flag > hench.git.* config > defaults.",
      },
      {
        title: "Settings saved on a task",
        content:
          "A PRD item can carry a `run` block saying how it should be run.\n" +
          "Each setting resolves as:\n" +
          "\n" +
          "  CLI flag > the task's run block > hench.* > llm.* > the default\n" +
          "\n" +
          "Resolution happens per task, after selection, so in --loop,\n" +
          "--iterations and --epic-by-epic every task runs with its own saved\n" +
          "settings, and a saved provider chooses the cli or api loop for that\n" +
          "task alone. An explicit flag applies to every task in the loop.\n" +
          "\n" +
          "Model intent is portable, since a task saved under one vendor may run\n" +
          "under another: the block carries a tier (light|standard|heavy) plus\n" +
          "optional exact model pins per vendor. On vendor V the agent model is\n" +
          "--model > models[V] > tier > hench.models.V > llm.* > default.\n" +
          "\n" +
          "--no-review and --no-skip-test-gate turn a saved setting off for one\n" +
          "run; a flag passed with its own negation is an error.\n" +
          "\n" +
          "A saved value this vendor cannot honour -- an incompatible model, a\n" +
          "provider with no loop, a review the provider cannot spawn, a\n" +
          "permission mode outside Claude -- is skipped with a warning naming the\n" +
          "task, and a block that fails validation is ignored whole. None of them\n" +
          "stops a run: one task's saved value must not strand a whole loop.",
      },
      {
        title: "Resolve (--resolve)",
        content:
          "hench run --task=<id> --resolve [flags] [dir] reads the same config and\n" +
          "parses the same flags as a run, resolved as an autonomous (--auto) run,\n" +
          "and prints one JSON object on stdout:\n" +
          "  task       id, title, status, level, blockedBy, claimedBy\n" +
          "  workspace  root, branch, isAnchor, dirty\n" +
          "  saved      the task's own run block, as rex validated it, or null\n" +
          "             when it carries none — also null when a malformed block\n" +
          "             was ignored, which is reported in warnings\n" +
          "  resolved   vendor, model, provider, permissionMode, review,\n" +
          "             reviewMode, reviewVendor, reviewModel, skipTestGate,\n" +
          "             maxTurns, tokenBudget, fresh,\n" +
          "             allowDirty, keepUnsaved, requireUnblocked,\n" +
          "             resetDeferred — each {value, source}, where\n" +
          "             source is the key that supplied it (cli-flag, task.run\n" +
          "             and its task.run.tier / task.run.models /\n" +
          "             task.run.reviewTier / task.run.reviewModels forms,\n" +
          "             hench.models.<vendor>, llm.routes, llm.tiers.<vendor>.<tier>,\n" +
          "             llm.model, llm.<vendor>.model, vendor-default, hench.<key>,\n" +
          "             autonomous-default, repository-trust, vendor-unsupported,\n" +
          "             built-in). A setting a saved value won also carries\n" +
          "             fallback {value, source}: what it would resolve to\n" +
          "             without the saved block — this project's own default\n" +
          "  options    the per-run options, with flag, type, values and scope\n" +
          "  refusals   [{code, message}] for each reason the run would not start:\n" +
          "             prd-unreadable (task is null), task-not-found, not-actionable, claimed-elsewhere,\n" +
          "             blocked (--require-unblocked, a blocker not completed),\n" +
          "             tree-not-conformant, vendor-unset, vendor-cli-missing,\n" +
          "             provider-unsupported, model-vendor-mismatch, dirty-tree,\n" +
          "             git-in-progress (--keep-unsaved during a merge or the like),\n" +
          "             unsaved-unreadable (--keep-unsaved, and an unsaved file or\n" +
          "             folder cannot be read, or no copy of it can be kept),\n" +
          "             unsaved-repository (--keep-unsaved, and an unsaved folder\n" +
          "             is a git repository of its own), unsaved-no-room\n" +
          "             (--keep-unsaved, and the disk has no room for the copy),\n" +
          "             unsaved-no-git (--keep-unsaved in a folder that is not\n" +
          "             in a git repository).\n" +
          "             files names them, and the files of dirty-tree\n" +
          "  warnings   [{code, message}] for a condition that does not stop the\n" +
          "             run: untrusted-repository, no-test-command (the full test\n" +
          "             gate would find nothing to run), or a saved setting that\n" +
          "             could not be applied as written (saved-settings-ignored,\n" +
          "             saved-model-incompatible, saved-provider-unavailable,\n" +
          "             saved-provider-overridden, saved-review-unsupported,\n" +
          "             saved-permission-mode-dropped)\n" +
          "  command    the equivalent ndx work command line. Built from flags\n" +
          "             alone: a task's saved settings apply to the run but are\n" +
          "             never written into it, so the command is what you typed\n" +
          "\n" +
          "Exits 0 when it reports refusals. Takes no claim, writes nothing (no\n" +
          "--reset-deferred, no commit), and starts no vendor CLI or LLM call.",
      },
      {
        title: "Plan the queue (--plan-queue)",
        content:
          "hench run --plan-queue [--format=json] [dir] groups the ready tasks of a\n" +
          "v2 PRD into tracks that can run side by side, by fixed rules and no model\n" +
          "call. A track is up to 3 tasks of one change, each of tier light or\n" +
          "standard, in dependency order; tracks offered together come from changes\n" +
          "whose touches do not overlap, and a change with no touches runs alone.\n" +
          "Tasks tagged review-critical, migration or cross-package are left out.\n" +
          "At most guard.maxConcurrentProcesses minus the runs active now are\n" +
          "offered, counting live runs in every worktree of the repository (this\n" +
          "one alone when git cannot list them; the summary says which).\n" +
          "JSON: lanes [{command, changeId, tasks [{id, title, reason}]}],\n" +
          "excluded [{id, title, reason}], activeRuns, activeRunsByWorktree\n" +
          "[{path, runs}], runLimit, summary.\n" +
          "Starts no run, takes no claim and writes no file. A track's command\n" +
          "chains its steps with &&; the step for a blocked task passes\n" +
          "--require-unblocked, so it refuses to start while a blocker is open\n" +
          "even when the step before exited 0 without completing.",
      },
    ],
    examples: [
      { command: "hench run", description: "Run next task (interactive selection)" },
      { command: "hench run --task=abc123 --resolve --review .", description: "Show what a reviewed run of abc123 would use, without running it" },
      { command: "hench run --task=abc123", description: "Run a specific task" },
      { command: "hench run --epic=\"Auth\" --auto", description: "Auto-run tasks in the Auth epic" },
      { command: "hench run --loop --epic-by-epic", description: "Continuously process epics in order" },
      { command: "hench run --dry-run .", description: "Preview the brief without execution" },
      { command: "hench run --auto --review", description: "Auto-run with an adversarial review pass after each task" },
      { command: "hench run --review --review-model=claude-fable-5-1", description: "Review on a specific model" },
    ],
    related: ["status", "show"],
  },
  record: {
    tool: "hench",
    command: "record",
    summary: "write an assisted run record to .hench/runs/",
    usage: "hench record --task=<id> [options] [dir]",
    description:
      "Writes a lightweight run record for work performed through a skill\n" +
      "(Claude Code or Codex) rather than a spawned hench agent, so it appears in run\n" +
      "history and is auditable. The record is marked assisted.\n" +
      "\n" +
      "Claude message usage and Codex rollout event_msg/token_count cumulative\n" +
      "total_token_usage are supported. Discovery uses CLAUDE_CODE_SESSION_ID\n" +
      "or CODEX_THREAD_ID; CODEX_HOME relocates sessions/YYYY/MM/DD and\n" +
      "archived_sessions. exec JSON output is not a rollout transcript.\n" +
      "When 'n-dx hench usage mark\n" +
      "--task=<id>' was run at the start of the task, the record claims exactly\n" +
      "what accumulated after that mark — the difference between two positions\n" +
      "in the transcript, computed here, per token class. Without a mark it\n" +
      "falls back to the spend since the previous record for the session (a\n" +
      "warning names the mark command). Marks and the watermark live in the\n" +
      "usage-cursors directory inside hench's own state directory.\n" +
      "\n" +
      "Precedence: explicit --*-tokens flags, then the mark, then the session\n" +
      "watermark, then unavailable usage. Missing/unsupported usage is stored\n" +
      "with unavailable diagnostics, not as measured zero. Counter resets or\n" +
      "mismatched sessions preserve the boundary for recovery; incomplete\n" +
      "reads are partial. Codex reasoning output is already in output tokens.\n" +
      "\n" +
      "A mark outranks the watermark, so marks nest: a review marked and\n" +
      "recorded inside a task's still-open window is recorded first. Each\n" +
      "record charges the span it claimed to the marks still outstanding that\n" +
      "enclose it, and a mark's window is read less whatever was charged to it.\n" +
      "The nested records therefore sum to the outer window rather than\n" +
      "overlapping it — the inner span is attributed to the inner record, and\n" +
      "the task keeps its own work from before and after. The record's note\n" +
      "says how much was excluded and why.\n" +
      "\n" +
      "--startedAt is the run's start time and nothing more: it never selects\n" +
      "usage. Omit it when a mark exists — the mark knows when the task began.\n" +
      "--since is a Claude-only explicit time window; Codex requires marks.\n" +
      "An unparseable --startedAt/--since value is an error, not a silent no-op.",
    options: [
      { flag: "--task=<id>", description: "Rex task ID the work addressed (required)" },
      { flag: "--title=<title>", description: "Task title (defaults to the task ID)" },
      { flag: "--status=<status>", description: "Run status: completed (default) | failed | cancelled | ..." },
      { flag: "--summary=<text>", description: "Short description of what was done" },
      { flag: "--turns=<n>", description: "Agent turns (default: the transcript's message count)" },
      { flag: "--no-tokens", description: "Record without token usage (the suppressed spend is discarded — it does not roll into the session's next record)" },
      { flag: "--mark=<id>", description: "Consume this usage mark instead of the one named by --task" },
      { flag: "--startedAt=<iso>", description: "Run start time (metadata only; defaults to the mark's time)" },
      { flag: "--since=<iso>", description: "Claim spend from this time only (explicit window; skips the mark)" },
      { flag: "--session=<id>", description: "Session to read (default: $CODEX_THREAD_ID or $CLAUDE_CODE_SESSION_ID)" },
      { flag: "--vendor=<vendor>", description: "Select transcript discovery: claude | codex" },
      { flag: "--transcript=<path>", description: "Read this transcript instead of searching by session" },
      { flag: "--input-tokens=<n>", description: "Set input tokens by hand (overrides the transcript)" },
      { flag: "--output-tokens=<n>", description: "Set output tokens by hand" },
      { flag: "--cache-creation-tokens=<n>", description: "Set cache-creation tokens by hand" },
      { flag: "--cache-read-tokens=<n>", description: "Set cache-read tokens by hand" },
      { flag: "--model=<id>", description: "Model to record (default: the transcript's, else config)" },
      { flag: "--format=json", description: "Output the new run ID and usage as JSON" },
    ],
    examples: [
      { command: "hench usage mark --task=abc123 && … && hench record --task=abc123 --status=completed", description: "Mark at the start, record at the end: usage is the difference" },
      { command: "hench record --task=abc123 --status=completed", description: "Without a mark: claims the spend since the session's previous record (warned)" },
      { command: "hench record --task=abc123 --title=\"Add auth\" --summary=\"Implemented login\"", description: "Record with title and summary" },
      { command: "hench record --task=abc123 --no-tokens", description: "Record without attributing any token usage" },
    ],
    related: ["usage", "run", "status", "show"],
  },
  usage: {
    tool: "hench",
    command: "usage",
    summary: "mark where a task's token usage starts",
    usage: "hench usage mark --task=<id> [dir] | hench usage marks [dir]",
    description:
      "mark: snapshot the current Claude Code or Codex session's cumulative usage\n" +
      "and transcript position under the task id, in .hench/usage-cursors/. Run\n" +
      "it the moment a task begins; 'hench record --task=<id>' then reports the\n" +
      "difference between that snapshot and the transcript at record time —\n" +
      "arithmetic on two positions in the same file, no typed timestamp.\n" +
      "Re-marking the same task overwrites. Without a session or transcript it\n" +
      "warns and marks nothing; the record then falls back to the watermark.\n" +
      "\n" +
      "marks: list the marks the session still holds.",
    options: [
      { flag: "--task=<id>", description: "Task (or skill:<name>) the mark is for (required for mark)" },
      { flag: "--session=<id>", description: "Session to read (default: $CODEX_THREAD_ID or $CLAUDE_CODE_SESSION_ID)" },
      { flag: "--vendor=<vendor>", description: "Select transcript discovery: claude | codex" },
      { flag: "--transcript=<path>", description: "Read this transcript instead of searching by session" },
      { flag: "--format=json", description: "Output the mark as JSON" },
    ],
    examples: [
      { command: "hench usage mark --task=abc123 .", description: "Mark the start of task abc123" },
      { command: "hench usage mark --task=skill:ndx-plan .", description: "Mark under a skill name when the item id is not known yet" },
      { command: "hench usage marks .", description: "Show pending marks for this session" },
    ],
    related: ["record"],
  },
  status: {
    tool: "hench",
    command: "status",
    summary: "show recent run history",
    usage: "hench status [options] [dir]",
    description:
      "Lists recent agent runs with their task, status, duration, and token usage.",
    options: [
      { flag: "--last=<n>", description: "Number of recent runs to show (default: 10)" },
      { flag: "--format=json", description: "Output as JSON" },
    ],
    examples: [
      { command: "hench status", description: "Show last 10 runs" },
      { command: "hench status --last=20", description: "Show last 20 runs" },
      { command: "hench status --format=json .", description: "Machine-readable output" },
    ],
    related: ["show", "run"],
  },
  show: {
    tool: "hench",
    command: "show",
    summary: "show full details of a specific run",
    usage: "hench show <run-id> [options] [dir]",
    description:
      "Displays comprehensive details about a single agent run including task\n" +
      "info, model, timing, turns, token usage, and the outcome.",
    options: [
      { flag: "--format=json", description: "Output as JSON" },
      { flag: "--events", description: "Display the RuntimeEvent stream (requires useEventPipeline)" },
    ],
    examples: [
      { command: "hench show abc123", description: "Show run details" },
      { command: "hench show abc123 --format=json", description: "JSON output for scripting" },
      { command: "hench show abc123 --events", description: "Display event stream for debugging" },
    ],
    related: ["status"],
  },
  review: {
    tool: "hench",
    command: "review",
    summary: "inspect what an adversarial review pass left behind",
    usage: "hench review pending <run-id> [options] [dir]",
    description:
      "Lists the findings a `--review` run deferred instead of capturing.\n" +
      "The reviewer runs headless, so nobody is at its capture prompt even\n" +
      "on an attended run: a finding it would have offered is parked with a\n" +
      "`deferred` disposition and an id rather than being dropped into\n" +
      "scrollback. A `--quick-review` run's deferred findings are listed\n" +
      "too, under `q` ids (review pass findings have `f` ids).\n" +
      "\n" +
      "Each finding is listed with its id, severity, verdict and failure\n" +
      "scenario. To capture one, run the /ndx-adversarial-review skill and\n" +
      "name the run and the ids — it owns the duplicate check and the choice\n" +
      "of parent that turning a finding into a PRD item requires.",
    options: [
      { flag: "--format=json", description: "Output as JSON" },
    ],
    examples: [
      { command: "hench review pending abc123", description: "List deferred findings for a run" },
      {
        command: "hench review pending abc123 --format=json",
        description: "Machine-readable output",
      },
    ],
    related: ["show", "status"],
  },
  unsaved: {
    tool: "hench",
    command: "unsaved",
    summary: "see, put back or delete the copies of unsaved files a build kept, or save files you added",
    usage: "hench unsaved list|put-back|done [run-id] [options] [dir]\n  hench unsaved files|save|put-mine-back [options] [dir]",
    description:
      "A build started with --keep-unsaved first copies every unsaved file, as\n" +
      "it is in the folder and as it is staged, to a folder inside git's own\n" +
      "that only you can read. The copy is in no commit and never leaves this\n" +
      "computer. It goes away when the build ends with every file as it was;\n" +
      "otherwise it stays until you are done with it. Files git ignores are not\n" +
      "copied, because they can hold passwords.\n" +
      "\n" +
      "  list       the runs that have a copy, and for each file whether it is\n" +
      "             as it was, changed or gone now\n" +
      "  put-back   write your version of the files back, with its mode and what\n" +
      "             was staged; what stands there now is kept in the same copy\n" +
      "  done       delete a copy; asks first in a terminal\n" +
      "\n" +
      "The run id can be left out while there is one copy.\n" +
      "\n" +
      "The app saves files you added with these. They read the files as JSON\n" +
      "from the standard input: {\"files\": [{\"path\", \"fingerprint\"}]}.\n" +
      "\n" +
      "  files          the unsaved files that can be saved, each with a\n" +
      "                 fingerprint of the version in the folder\n" +
      "  save           one commit with these files alone, in your name; the\n" +
      "                 project's hooks run. Refuses when a file changed since.\n" +
      "                 To replace another staged version of a file, pass the\n" +
      "                 \"staged\" that the refusal gave\n" +
      "  put-mine-back  after a hook changed a file: your version again, with\n" +
      "                 the \"mine\" that the refusal gave. Saves nothing\n" +
      "\n" +
      "None of these runs while a build runs in this folder.",
    options: [
      { flag: "--only", description: "files: only those named on the standard input" },
      { flag: "--path=<file>", description: "put-back: only this file, named as 'list' shows it" },
      { flag: "--yes", description: "done: delete without asking; needed outside a terminal" },
      { flag: "--format=json", description: "Output as JSON" },
    ],
    examples: [
      { command: "hench unsaved list", description: "Which copies there are" },
      { command: "hench unsaved put-back abc123 --path=src/app.ts", description: "Put one file back" },
      { command: "hench unsaved done abc123 --yes", description: "Delete a copy" },
    ],
    related: ["run", "show", "save-points"],
  },
  "save-points": {
    tool: "hench",
    command: "save-points",
    summary: "keep a copy of the folder before a build, and set aside what a stopped step left",
    usage: "hench save-points save|list|set-aside|bring-back|delete [id] [options] [dir]",
    description:
      "A save point is a copy of every unsaved file, as it is in the folder and\n" +
      "as it is staged, in a folder inside git's own that only you can read. It\n" +
      "is in no commit and never leaves this computer. Files git ignores are\n" +
      "not in it, because they can hold passwords, and neither are git\n" +
      "repositories inside the project.\n" +
      "\n" +
      "  save        make one for a request; the newest 20 are kept\n" +
      "  list        the save points of the project\n" +
      "  set-aside   take what a step left unsaved since a save point out of the\n" +
      "              folder, into a save point of its own that is never deleted\n" +
      "              by itself; commits and your own unsaved files stay\n" +
      "  bring-back  put what was set aside in the folder again\n" +
      "  delete      delete a save point\n" +
      "\n" +
      "Setting aside and bringing back do all of it or nothing: when a file is in\n" +
      "the way, or one of your own is not as it was, it is named and everything\n" +
      "stays or is put back. A file somebody changes meanwhile stays as they\n" +
      "have it. Both work only in the project folder the save point is of. All\n" +
      "but list are refused while a build runs in this folder. A refusal exits\n" +
      "with 1; with --format=json it is an answer with ok, code, said and files.",
    options: [
      { flag: "--for=<request-id>", description: "save: the request it is for; list: only those of this request" },
      { flag: "--run=<run-id>", description: "set-aside: the stopped run, to say which files its record does not name" },
      { flag: "--yes", description: "delete: needed, since deleting cannot be undone" },
      { flag: "--format=json", description: "Output as JSON" },
    ],
    examples: [
      { command: "hench save-points save --for=abc123", description: "Keep a copy before a build" },
      { command: "hench save-points set-aside <id>", description: "Set aside what a stopped step left" },
      { command: "hench save-points bring-back <id>", description: "Bring it back" },
    ],
    related: ["unsaved", "run"],
  },
  runs: {
    tool: "hench",
    command: "runs",
    summary: "classify why a run did not complete and rank the next action",
    usage: "hench runs diagnose <run-id> [options] [dir]",
    description:
      "Classifies a run that did not complete from its record, its events\n" +
      "and its review report, with fixed rules and no model call. Classes:\n" +
      "test-gate-new, test-gate-preexisting, completion-held, review-blocked,\n" +
      "claim-lost, budget-timeout, vendor-transient, no-changes, unclassified.\n" +
      "\n" +
      "Prints the evidence the class rests on and the ranked next actions.\n" +
      "On a task's second failed attempt it stops recommending a re-run and\n" +
      "leads with a follow-up fix or a split. Read-only; the run-end path\n" +
      "stores the same verdict on the record as `diagnosis`.",
    options: [
      { flag: "--format=json", description: "Output as JSON: runId, taskId, class, summary, evidence, actions, attempt" },
    ],
    examples: [
      { command: "hench runs diagnose abc123", description: "Explain why a run failed" },
      { command: "hench runs diagnose abc123 --format=json", description: "Machine-readable output" },
    ],
    related: ["show", "status"],
  },
  config: {
    tool: "hench",
    command: "config",
    summary: "view or edit workflow configuration",
    usage: [
      "hench config [dir]",
      "hench config <key> [dir]",
      "hench config <key> <value> [dir]",
      "hench config --interactive [dir]",
      "hench config accept [dir]",
    ],
    description:
      "Manages .hench/config.json settings including provider, max turns,\n" +
      "guard rules, retry behavior, and task selection preferences.\n" +
      "\n" +
      "`model` is deprecated and ignored — it has never been read. To run the\n" +
      "agent on a different model from analyze/plan/Ask, set the per-vendor\n" +
      "override `hench.models.<vendor>` in .n-dx.json. It applies only to the\n" +
      "active vendor, and --model still wins over it.\n" +
      "\n" +
      "`hench config accept` takes n-dx's own config files (.n-dx.json,\n" +
      ".n-dx.local.json, .mcp.json, .claude/settings*.json, .codex/config.toml)\n" +
      "as reviewed, as `hench run --accept-config-changes` does, without starting\n" +
      "a run. Use it after reviewing a change made between runs that no n-dx\n" +
      "command wrote, so the next run starts. Refused while a run holds the config.",
    options: [
      { flag: "--interactive", description: "Launch interactive configuration menu" },
      { flag: "--format=json", description: "Output current config as JSON (with accept: the accepted paths)" },
      { flag: "--expect=<token>", description: "With accept: accept only if the changes are still the ones the token was computed from (the dashboard passes the token of the list it showed)" },
    ],
    examples: [
      { command: "hench config", description: "Display all current settings" },
      { command: "hench config maxTurns", description: "Show the current turn limit" },
      { command: "hench config maxTurns 80", description: "Raise the turn limit" },
      {
        command: "n-dx config hench.models.claude opus",
        description: "Pin the agent's Claude model (model is deprecated)",
      },
      { command: "hench config --interactive", description: "Interactive menu for all settings" },
      { command: "hench config accept .", description: "Accept a reviewed change to n-dx's config so the next run starts" },
    ],
    related: ["template"],
  },
  template: {
    tool: "hench",
    command: "template",
    summary: "manage workflow templates",
    usage: "hench template <subcommand> [id] [options] [dir]",
    description:
      "Workflow templates are pre-configured sets of hench settings that can\n" +
      "be applied to quickly switch between different execution strategies.",
    sections: [
      {
        title: "Subcommands",
        content:
          "list                  List all available templates (built-in and user)\n" +
          "show <id>             Show template details and settings\n" +
          "apply <id>            Apply a template to current config\n" +
          "save <id>             Save current config as a user template\n" +
          "delete <id>           Delete a user-defined template",
      },
    ],
    options: [
      { flag: "--name=\"...\"", description: "Template name (for save)" },
      { flag: "--description=\"...\"", description: "Template description (for save)" },
      { flag: "--format=json", description: "Output as JSON (for list, show)" },
    ],
    examples: [
      { command: "hench template list", description: "List all templates" },
      { command: "hench template apply cautious", description: "Apply the cautious template" },
      { command: "hench template save my-setup --name=\"My Setup\" --description=\"Custom config\"", description: "Save current config as template" },
    ],
    related: ["config"],
  },
  trust: {
    tool: "hench",
    command: "trust",
    summary: "review or accept what this checkout ships as execution config",
    usage: [
      "hench trust [status] [options] [dir]",
      "hench trust accept [dir]",
      "hench trust revoke [dir]",
    ],
    description:
      "Files n-dx reads to decide what it may execute usually live in the\n" +
      "repository and are tracked by git: the guard in .hench/config.json\n" +
      "(command allowlist, blocked paths, git subcommands, permission mode,\n" +
      "env.allow, autonomous/autoCommit/skipFullTestGate, apiKeyEnv, claudePath),\n" +
      "the llm.*.cli_path / api_endpoint / local host and web.auth in .n-dx.json,\n" +
      "the test command in .rex/config.json, the MCP servers in .mcp.json, the\n" +
      "assistants' own files (.claude/settings.json, .claude/hooks/, .codex/config.toml)\n" +
      "and every run block saved on a PRD item. A clone, a fork or a checked-out\n" +
      "pull request can therefore widen them.\n" +
      "\n" +
      "status compares them to the defaults for the project's language and\n" +
      "lists what is wider, plus what else came with the checkout (PRD items,\n" +
      "analysis, run records). Until you accept, hench runs under the default\n" +
      "guard (allowlists intersected with it, blocked paths added, env.allow\n" +
      "ignored), lowers bypassPermissions to acceptEdits, ignores the cli_path,\n" +
      "claudePath, api_endpoint, local host and apiKeyEnv the checkout sets\n" +
      "(your .n-dx.local.json still applies), and verify_criteria does not run\n" +
      "the repository's test command.\n" +
      "\n" +
      "accept records the current configuration's digest in your ndx home\n" +
      "(not in the repository). A later change to those files shows as\n" +
      "CHANGED and restricts again until reviewed. revoke forgets the decision.",
    options: [
      { flag: "--format=json", description: "Print the full evaluation as JSON" },
    ],
    examples: [
      { command: "hench trust .", description: "Review this checkout" },
      { command: "hench trust accept .", description: "Accept its execution config" },
    ],
    related: ["run", "config"],
  },
  cache: {
    tool: "hench",
    command: "cache",
    summary: "inspect or clear the session cache",
    usage: [
      "hench cache list [options] [dir]",
      "hench cache clear [options] [dir]",
    ],
    description:
      "The session cache is what lets a task skip cold start. It holds two\n" +
      "independent scopes in .hench/session-cache.json:\n" +
      "\n" +
      "  parent  the orientation session the \"fork\" strategy forks per task\n" +
      "  batch   the running session the \"batch\" strategy resumes per task\n" +
      "\n" +
      "list shows what each scope holds — session id, age, vendor and model,\n" +
      "and for a batch chain the worktree, ref, analysis fingerprint and\n" +
      "policy hash it was opened under. An entry that is dead for everyone\n" +
      "(too old, idle too long, unreadable, or written by another version) is\n" +
      "marked [dead] with the reason.\n" +
      "\n" +
      "clear removes a scope. The scopes are cleared independently, so\n" +
      "dropping a stale batch chain never costs you a good orientation\n" +
      "parent. --dead removes only the dead entries and leaves live ones.\n" +
      "\n" +
      "Clearing is cheap and self-correcting: the next run re-orients or opens\n" +
      "a new session, which costs one spawn. A run already evicts dead entries\n" +
      "in the scopes its strategy does not read, so routine use needs no\n" +
      "maintenance — this command is for when you want to see or force it.\n" +
      "\n" +
      "The cache never holds prompt or transcript content: only ids, hashes,\n" +
      "counters, timestamps, and the previous task's title.",
    options: [
      { flag: "--scope=<scope>", description: "parent | batch | all (default: all)" },
      { flag: "--dead", description: "clear: remove only entries that are dead, keeping live ones" },
      { flag: "--format=json", description: "list: output as JSON" },
    ],
    examples: [
      { command: "hench cache list", description: "Show both scopes and why an entry would be declined" },
      { command: "hench cache clear --scope=batch", description: "Drop the batch chain, keep the orientation parent" },
      { command: "hench cache clear --dead", description: "Evict only expired, idle or malformed entries" },
      { command: "hench cache list --format=json .", description: "Machine-readable output" },
    ],
    related: ["run", "config"],
  },
  "check-runs": {
    tool: "hench",
    command: "check-runs",
    summary: "audit runs recorded as running, in every worktree",
    usage: "hench check-runs [options] [dir]",
    description:
      "A run stays \"running\" until its process writes a terminal status; a crash\n" +
      "or kill -9 leaves it that way. Lists every running record in every\n" +
      "worktree of the repository, grouped by worktree, with a verdict\n" +
      "(live, foreign, unknown, orphaned) and the reason. The recorded pid\n" +
      "decides first, then lock files. Ending a run signals no process.",
    options: [
      { flag: "--fix", description: "End orphaned runs (status failed, error \"Ended by audit reconciliation: ...\")" },
      { flag: "--include-unknown", description: "With --fix, also end runs that could not be confirmed" },
      { flag: "--strict", description: "Exit 1 when any running record is not live (CI pre-flight)" },
      { flag: "--worktree=<path>", description: "Audit only the worktree containing <path>" },
      { flag: "--format=json", description: "Output verdicts as JSON for scripting" },
    ],
    examples: [
      { command: "hench check-runs", description: "Audit every worktree" },
      { command: "hench check-runs --fix", description: "End orphaned runs" },
      { command: "hench check-runs --strict --format=json", description: "Pre-flight check for scripts" },
      { command: "hench check-runs --worktree=../feature-x", description: "Audit one worktree" },
    ],
    related: ["status", "show"],
  },
  "backfill-commits": {
    tool: "hench",
    command: "backfill-commits",
    summary: "fill commits on run records written without one",
    usage: "hench backfill-commits [options] [dir]",
    description:
      "A run record's commits tie the run, and so its task, to the code it\n" +
      "changed. The live path fills them from startHead..HEAD; a record written\n" +
      "before startHead existed has none. This reads the main branch once and\n" +
      "ties each commit to at most one run: a subject naming the run id, then\n" +
      "an N-DX-Item trailer naming the run's task, then the run's time window\n" +
      "(startedAt to finishedAt plus --pad) when no other run's window holds it.\n" +
      "Merge and chore(prd) commits are never attributed; a record that has\n" +
      "commits is left alone, so the command is idempotent. Each commit written\n" +
      "says how it was tied (attribution: subject, trailer or window).",
    options: [
      { flag: "--ref=<branch>", description: "The branch the commits landed on (default: origin/HEAD, origin/main, main, then HEAD)" },
      { flag: "--pad=<minutes>", description: "How far a run's window reaches past its last recorded time, used only when no window proper holds the commit (default 10)" },
      { flag: "--max-window=<minutes>", description: "A run whose window is longer than this (a run an audit ended weeks later) attributes nothing by window (default 360)" },
      { flag: "--dry-run", description: "Report what would be filled without writing" },
      { flag: "--format=json", description: "Output the plan as JSON for scripting" },
    ],
    examples: [
      { command: "hench backfill-commits --dry-run", description: "See what history can be tied to runs" },
      { command: "hench backfill-commits --ref=main", description: "Fill from the local main when origin is not the canonical repository" },
    ],
    related: ["status", "show"],
  },
  "validate-tokens": {
    tool: "hench",
    command: "validate-tokens",
    summary: "validate Codex token reporting accuracy",
    usage: "hench validate-tokens [options] [dir]",
    description:
      "Validates token reporting across all agent runs, checking for:\n" +
      "  - Non-zero token values in Codex runs\n" +
      "  - Outlier detection (tokens outside expected ranges)\n" +
      "  - Vendor attribution accuracy (Codex vs Claude)\n" +
      "  - Codex and Claude token comparability for similar tasks",
    options: [
      { flag: "--format=json", description: "Output as JSON for scripting" },
      { flag: "--strict", description: "Exit with error code if validation fails" },
      { flag: "--limit=<n>", description: "Validate only N most recent runs (default: 20)" },
      { flag: "--codex-only", description: "Validate only Codex runs" },
    ],
    examples: [
      { command: "hench validate-tokens", description: "Validate all recent runs" },
      { command: "hench validate-tokens --codex-only", description: "Validate only Codex runs" },
      { command: "hench validate-tokens --format=json .", description: "JSON output for analysis" },
      { command: "hench validate-tokens --strict --limit=5", description: "Strict validation of last 5 runs" },
    ],
    related: ["status", "show"],
  },
};

/** Related commands for each hench command (shown as "See also"). */
const RELATED_COMMANDS: Record<string, string[]> = {
  init: ["run", "config"],
  run: ["status", "show"],
  record: ["usage", "status", "show"],
  usage: ["record"],
  status: ["show", "run", "check-runs", "validate-tokens"],
  show: ["status"],
  runs: ["show", "status"],
  config: ["template"],
  template: ["config"],
  cache: ["run", "config"],
  trust: ["run", "config"],
  "check-runs": ["status", "show"],
  "validate-tokens": ["status", "show"],
};

/**
 * Get the help text for a command without printing it.
 * Returns null if the command has no dedicated help.
 */
export function getCommandHelp(command: string): string | null {
  const def = COMMAND_DEFS[command];
  if (!def) return null;

  const related = def.related && def.related.length > 0
    ? def.related
    : RELATED_COMMANDS[command];

  const fullDef: HelpDefinition = {
    ...def,
    related: related && related.length > 0 ? related : undefined,
  };

  return formatHelp(fullDef);
}

/**
 * Show command-specific help. Returns true if help was shown, false if
 * the command has no dedicated help.
 */
export function showCommandHelp(command: string): boolean {
  const text = getCommandHelp(command);
  if (!text) return false;
  console.log(text);
  return true;
}
