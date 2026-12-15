/**
 * Command-specific help content for the rex CLI.
 *
 * Each command has a dedicated help definition that includes:
 *   - Synopsis / usage pattern
 *   - Relevant flags only (not the full global options list)
 *   - 2–3 practical examples
 *
 * Uses the shared formatHelp() from @n-dx/llm-client for consistent
 * presentation with semantic color coding across all n-dx packages.
 *
 * @module rex/cli/help
 */

import { formatHelp } from "@n-dx/llm-client";
import type { HelpDefinition } from "@n-dx/llm-client";
import { PRD_TREE_DIRNAME, SLUG_RULE_SUMMARY } from "../store/index.js";

/** Map of command name → help definition. */
const COMMAND_DEFS: Record<string, HelpDefinition> = {
  init: {
    tool: "rex",
    command: "init",
    summary: "initialize a .rex/ directory",
    usage: "rex init [dir]",
    description:
      "Sets up .rex/ with config.json, workflow.md, and a PRD tree in the target\n" +
      "directory (defaults to the current directory). A new project gets an\n" +
      "empty v2 tree (product/index.md); an existing PRD keeps its layout.",
    options: [
      { flag: "--project=<name>", description: "Project name for config (default: directory basename)" },
      { flag: "--analyze", description: "Also run SourceVision analysis after init" },
    ],
    examples: [
      { command: "rex init", description: "Initialize in current directory" },
      { command: "rex init ./my-project", description: "Initialize in a specific directory" },
      { command: "rex init --analyze .", description: "Initialize and analyze codebase" },
    ],
    related: ["status", "analyze"],
  },
  status: {
    tool: "rex",
    command: "status",
    summary: "show PRD tree with completion stats",
    usage: "rex status [options] [dir]",
    description:
      "Displays the full PRD hierarchy with status icons, progress bars, and\n" +
      "optional token usage summary. Completed subtrees and deleted items are\n" +
      "hidden by default.",
    options: [
      { flag: "--all", description: "Show all items including completed and deleted ones" },
      { flag: "--coverage", description: "Show test coverage per task" },
      { flag: "--tokens=false", description: "Hide token usage summary (shown by default)" },
      { flag: "--since=<ISO>", description: "Filter token usage after this timestamp" },
      { flag: "--until=<ISO>", description: "Filter token usage before this timestamp" },
      { flag: "--format=tree|json", description: "Output format (default: tree)" },
      { flag: "--group-by=<facet>", description: "Group items by facet value instead of hierarchy" },
      { flag: "--stale", description: "Show only stale items (in_progress > 48h)" },
      { flag: "--show-individual", description: "Render one labeled section per PRD file (canonical + branch-scoped)" },
    ],
    examples: [
      { command: "rex status", description: "Show PRD tree (hides completed)" },
      { command: "rex status --all", description: "Show everything including completed and deleted items" },
      { command: "rex status --group-by=component", description: "Group items by component facet" },
      { command: "rex status --stale", description: "Show stale in-progress items" },
      { command: "rex status --show-individual", description: "Per-PRD breakdown (one section per .rex/prd*.md file)" },
      { command: "rex status --show-individual --format=json", description: "Per-PRD breakdown as a JSON array" },
      { command: "rex status --format=json .", description: "Machine-readable JSON output" },
    ],
    related: ["next", "usage"],
  },
  next: {
    tool: "rex",
    command: "next",
    summary: "print the next actionable task or change",
    usage: "rex next [options] [dir]",
    description:
      "Finds the highest-priority task that is ready to work on (not blocked,\n" +
      "not deferred). On a v2 tree a change with no tasks counts as one task.\n" +
      "Shows the task or change with its parent chain and explains why\n" +
      "it was selected. On a branch with a work set (rex branch add), only\n" +
      "that branch's tasks are picked.",
    options: [
      { flag: "--any", description: "Pick outside the current branch's work set" },
      { flag: "--format=json", description: "Output as JSON" },
    ],
    examples: [
      { command: "rex next", description: "Show next task to work on" },
      { command: "rex next --format=json .", description: "Machine-readable output for scripting" },
    ],
    related: ["status", "update"],
  },
  add: {
    tool: "rex",
    command: "add",
    summary: "add items to the PRD",
    usage: [
      "rex add <level> --title=\"...\" [options] [dir]",
      "rex add \"<description>\" [\"<desc2>\" ...] [dir]",
      "rex add --file=<path> [dir]",
      "echo \"description\" | rex add [dir]",
    ],
    description:
      "Manual mode creates a single item at the specified level. Smart mode\n" +
      "uses an LLM to analyze your description(s) and generate a structured\n" +
      "PRD proposal with epics, features, tasks, and subtasks.\n" +
      "In interactive smart mode, rex prompts for duplicate handling only when\n" +
      "selected proposal nodes match existing PRD items.",
    sections: [
      { title: "Levels", content: "epic, feature, task, subtask" },
      {
        title: "On a v2 PRD (product/ and changes/)",
        content:
          "Every add creates a change, or a task or subtask under --parent:\n" +
          "  rex add [change|task|subtask] --title=\"...\" [--parent=<id>]\n" +
          "A description (or --file, or stdin) becomes one change each, with no LLM;\n" +
          "with --format=json and no --accept it is a preview that writes nothing.\n" +
          "A new change lands in the Inbox; the output names it and the suggested\n" +
          "placement, which 'rex change place' records. Levels are refused.\n" +
          "--criterion is the item's acceptance criteria (done when). A capability's\n" +
          "capability criteria are edited with 'rex product edit' or 'rex change place'\n" +
          "(--capability-criterion), never here.",
      },
      {
        title: "Duplicate handling (smart mode)",
        content:
          "Prompt: Duplicate action (c/m/p)\n" +
          "c=cancel: abort write, create nothing\n" +
          "m=merge: update matched existing items and add only non-duplicates\n" +
          "p=proceed anyway: create duplicates and persist override markers\n" +
          "Empty/invalid input defaults to cancel.",
      },
    ],
    options: [
      { flag: "--title=\"...\"", description: "Item title (required for manual mode)", required: true },
      { flag: "--level=<level>", description: "Item level (alternative to positional level)" },
      { flag: "--parent=<id>", description: "Parent item ID to nest under" },
      { flag: "--priority=<p>", description: "Priority: critical, high, medium, low" },
      { flag: "--prioritized", description: "v2 change only, manual mode: list it first in the Inbox and Open changes" },
      { flag: "--short-title=\"...\"", description: "Short name the dashboard shows in place of the title, manual mode only; refused when an open item already shows that name. Without it, a title past ten words is named by the light-tier model after the add (rex.generateShortTitles, on by default)" },
      { flag: "--no-short-title", description: "Do not ask the model for a short title on this add" },
      { flag: "--generated-short-title=\"...\"", description: "v2 description add of one change: a short title a model drafted (the JSON preview's shortTitle); bounded to ten words and dropped, not refused, when an open item already shows it" },
      { flag: "--summary=\"...\"", description: "Plain-language summary for a non-coder: what the work does and why it is worth doing (manual mode, or a v2 description add)" },
      { flag: "--summarize", description: "v2 JSON preview of a description add: draft each change's plain-language summary with the light-tier model, and in the same call a short title for a title past ten words" },
      { flag: "--description=\"...\"", description: "Item description" },
      { flag: "--criterion=\"...\"", description: "Acceptance criterion (done when) for this item, manual mode only (repeatable, one per flag); not a capability criterion" },
      { flag: "--blocked-by=<id,...>", description: "IDs this item waits on, manual mode only (comma-separated or repeated; --blockedBy also accepted)" },
      { flag: "--type=<type>", description: "v2 only: change (default), task or subtask" },
      { flag: "--area=<id|slug>", description: "v2 only: suggest placement among this area's capabilities and constraints only" },
      { flag: "--source=\"...\"", description: "Item source, manual mode only (e.g. ndx-capture)" },
      { flag: "--file=<path>", description: "Import from a freeform text file (repeatable)" },
      { flag: "--accept", description: "Auto-accept LLM proposals without review" },
      { flag: "--model=<name>", description: "Override LLM model for smart mode" },
    ],
    examples: [
      { command: "rex add epic --title=\"User auth\"", description: "Add an epic manually" },
      { command: "rex add task --title=\"Login form\" --parent=abc", description: "Add a task under a parent" },
      { command: "rex add task --title=\"Login form\" --parent=abc --criterion=\"Rejects an empty password\" --criterion=\"Locks after 5 failures\" --source=ndx-capture", description: "Add a task with acceptance criteria and a source" },
      { command: "rex add task --title=\"Checkout page\" --parent=abc --blocked-by=t1,t2", description: "Add a task that waits on two others" },
      { command: "rex add \"Add dark mode support\"", description: "Smart add from description" },
      { command: "rex add --file=ideas.txt --file=notes.md .", description: "Import from multiple files" },
      { command: "rex add --title=\"Refund card payments\" --criterion=\"A refund reaches the card\"", description: "v2: add a change to the Inbox with acceptance criteria" },
    ],
    related: ["analyze", "update", "change"],
  },
  product: {
    tool: "rex",
    command: "product",
    summary: "show or edit the product layer (v2 PRD)",
    usage: [
      "rex product show [<node>] [options] [dir]",
      "rex product edit <node> [--statement=\"...\"] [--capability-criterion=\"<id>: <text>\"] [--editorial] [dir]",
    ],
    description:
      "show: the areas, capabilities and constraints with computed status and\n" +
      "health; with a node (id, display id or alias), that capability or\n" +
      "constraint in detail: statement, capability criteria and the changes on it.\n\n" +
      "edit: change a capability's or constraint's statement or capability\n" +
      "criteria directly. A met node then reads revised and gets a drafted change\n" +
      "in the Inbox to build it; --editorial says only the wording moved, so it\n" +
      "stays met. Editing it back to its met spec withdraws the draft.\n\n" +
      "Capability criteria (--capability-criterion) are the standing requirement\n" +
      "a capability is met against. They are not acceptance criteria: those are a\n" +
      "work item's done-when, set with --criterion on 'rex add'.\n" +
      "v2 PRD only; refused on a v1 PRD (.rex/prd_tree/).",
    options: [
      { flag: "--statement=\"...\"", description: "edit: the node's new statement" },
      { flag: "--capability-criterion=\"<id>: <text>\"", description: "edit: add (new id) or replace (existing id) a capability criterion (repeatable). Not --criterion" },
      { flag: "--remove-capability-criterion=<id>", description: "edit: remove a capability criterion (repeatable)" },
      { flag: "--editorial", description: "edit: wording only, nothing to build; the node stays met" },
      { flag: "--summary=\"...\"", description: "edit: History line, or the drafted amendment's summary" },
      { flag: "--format=json", description: "Machine-readable output" },
    ],
    examples: [
      { command: "rex product show", description: "The product layer with status and health" },
      { command: "rex product show A1.1", description: "One capability: statement, capability criteria, changes" },
      { command: "rex product edit A1.1 --capability-criterion=\"c3: A refund reaches the card\"", description: "Add a capability criterion; drafts a change" },
      { command: "rex product edit A1.1 --statement=\"A shopper pays by card.\" --editorial", description: "Reword without drafting a change" },
    ],
    related: ["change", "add", "health"],
  },
  change: {
    tool: "rex",
    command: "change",
    summary: "list the Inbox, place or apply a change (v2 PRD)",
    usage: [
      "rex change inbox [--format=json] [dir]",
      "rex change place <change> [--target=<node>] [--relation=touches|amends] [options] [dir]",
      "rex change place <change> --propose --type=capability|constraint --under=<area> --title=\"...\" [options] [dir]",
      "rex change apply <change> [--force] [dir]",
    ],
    description:
      "inbox: list every open change awaiting placement (needsPlacement), oldest\n" +
      "first: id, title, intent, age in days (from when the change was first\n" +
      "recorded) and the placement rules' top 5 candidates with their scores and\n" +
      "reasons. On a v1 PRD it answers 'not applicable' and exits 0 (JSON:\n" +
      "{ \"applicable\": false }).\n\n" +
      "place: without --target, print the placement rules' shortlist of\n" +
      "capabilities and constraints the change could amend or touch, best first.\n" +
      "With --target, record it: touches joins the change's touches; amends adds\n" +
      "an amendment, whose new statement (--proposed) and capability criteria\n" +
      "edits (--capability-criterion, --remove-capability-criterion) apply needs.\n" +
      "When nothing on the shortlist fits, --propose records a new capability or\n" +
      "constraint under a live area instead (not with --target or --relation); it\n" +
      "joins the product layer when the change is applied.\n" +
      "Each clears needsPlacement. An applied change (history left in the Inbox)\n" +
      "is placed with touches only: its amendments already reached the map, so\n" +
      "amends and --propose are refused. A cancelled or deleted change is not placed.\n\n" +
      "apply: apply the change's amendments to the product layer as a steward,\n" +
      "whatever rex.applyOn says, and stamp the change applied. Refused whole,\n" +
      "listing every problem, when an amendment does not fit or its target's spec\n" +
      "moved since it was drafted (--force overrides that last check).\n\n" +
      "--capability-criterion edits the target capability's capability criteria.\n" +
      "It is not --criterion, the acceptance criteria (done when) a change or\n" +
      "task gets on 'rex add'.\n" +
      "v2 PRD only; refused on a v1 PRD (.rex/prd_tree/).",
    options: [
      { flag: "--target=<node>", description: "place: capability or constraint (id or display id); omit for the shortlist" },
      { flag: "--relation=<r>", description: "place: touches or amends (default: the rules' relation)" },
      { flag: "--propose", description: "place: propose a new capability or constraint; needs --type, --under and --title" },
      { flag: "--type=<t>", description: "place, propose: capability or constraint" },
      { flag: "--under=<area>", description: "place, propose: the live area it goes under (id or display id)" },
      { flag: "--title=\"...\"", description: "place, propose: the new node's title" },
      { flag: "--summary=\"...\"", description: "place, amends or propose: the amendment's summary (default: the change's title)" },
      { flag: "--proposed=\"...\"", description: "place, amends: the target's replacement statement; propose: the new node's statement" },
      { flag: "--capability-criterion=\"<id>: <text>\"", description: "place, amends: add (new id) or replace (existing id) a capability criterion of the target; propose: one of the new capability's (repeatable)" },
      { flag: "--remove-capability-criterion=<id>", description: "place, amends: remove a capability criterion of the target (repeatable)" },
      { flag: "--force", description: "apply: apply amendments whose target's spec moved since drafting" },
      { flag: "--format=json", description: "Machine-readable output" },
    ],
    examples: [
      { command: "rex change inbox", description: "List the changes awaiting placement, with age and shortlist" },
      { command: "rex change place CH-2", description: "Show where the change could go" },
      { command: "rex change place CH-2 --target=A1.1 --relation=touches", description: "It works on the capability" },
      { command: "rex change place CH-2 --target=A1.1 --relation=amends --capability-criterion=\"c3: A refund reaches the card\"", description: "It adds a capability criterion" },
      { command: "rex change place CH-2 --propose --type=capability --under=A1 --title=\"Refund by card\"", description: "Nothing fits: propose a new capability" },
      { command: "rex change apply CH-2", description: "Apply its amendments to the product layer" },
    ],
    related: ["product", "add", "health"],
  },
  branch: {
    tool: "rex",
    command: "branch",
    summary: "assign tasks to the current branch's work set (v2 PRD)",
    usage: [
      "rex branch add <id>… [--move] [--format=json] [dir]",
      "rex branch remove <id>… [--format=json] [dir]",
      "rex branch show [--format=json] [dir]",
    ],
    description:
      "A branch's work set is the tasks assigned to it, recorded on the branch as\n" +
      "delivery: { branch } in state.yaml. A task sits on at most one branch.\n\n" +
      "add: assign tasks to the checked-out branch. A change id assigns its open\n" +
      "tasks (a change with no tasks counts as one task, and its branch covers the\n" +
      "tasks it is later split into unless a task has its own). A task already on\n" +
      "another branch is refused, naming it, unless --move takes it over.\n" +
      "remove: clear tasks (or a change's tasks) from the checked-out branch. A task\n" +
      "on it only through its change stays; remove the change.\n" +
      "show: list the branch's open tasks grouped by change, with their status.\n\n" +
      "Ids are full ids, display ids or change ids. Refused on the default branch\n" +
      "and on a detached HEAD: a work set belongs to a feature branch. Nothing is\n" +
      "committed. v2 PRD only.",
    options: [
      { flag: "--move", description: "add: take tasks already on another branch" },
      { flag: "--format=json", description: "Machine-readable output" },
    ],
    examples: [
      { command: "rex branch add CH-2", description: "Put CH-2's open tasks on this branch" },
      { command: "rex branch add <task-id> --move", description: "Take a task from another branch" },
      { command: "rex branch remove CH-2", description: "Take them off again" },
      { command: "rex branch show", description: "List this branch's work set" },
    ],
    related: ["change", "next", "status"],
  },
  update: {
    tool: "rex",
    command: "update",
    summary: "update an existing PRD item",
    usage: "rex update <id> [options] [dir]",
    description:
      "Modify the status, priority, prioritized flag, title, short title, summary, description, acceptance criteria, dependencies, source, or assignee of a PRD item.\n" +
      "Status transitions are validated (e.g. completed → pending requires --force).",
    options: [
      { flag: "--status=<s>", description: "New status: pending, in_progress, completed, failing, deferred, blocked, deleted" },
      { flag: "--priority=<p>", description: "New priority: critical, high, medium, low" },
      { flag: "--prioritized[=false]", description: "A change only: listed first in the Inbox and Open changes. On a v1 PRD an epic takes it, but it is only stored there and orders nothing; --prioritized=false removes it" },
      { flag: "--title=\"...\"", description: "New title. Without --short-title the stored short title is removed, and a new title past ten words is named by the light-tier model after the save (rex.generateShortTitles, on by default)" },
      { flag: "--short-title=\"...\"", description: "New short name shown in place of the title; refused when an open item already shows that name; --short-title= removes it" },
      { flag: "--no-short-title", description: "With --title: do not ask the model for a new short title (the stored one is still removed)" },
      { flag: "--summary=\"...\"", description: "New plain-language summary (what the work does and why it is worth doing); --summary= removes it" },
      { flag: "--description=\"...\"", description: "New description" },
      { flag: "--criterion=\"...\"", description: "Acceptance criterion; repeat per criterion. Replaces the whole list; --criterion= on its own clears it" },
      { flag: "--blocked-by=<id,...>", description: "IDs this item waits on (comma-separated or repeated; replaces the list); --blocked-by= clears it. --blockedBy also accepted" },
      { flag: "--source=\"...\"", description: "Where the item came from; --source= removes it" },
      { flag: "--assignee=\"...\"", description: "Who the item belongs to, matched by 'ndx work --mine' and inherited by children; --assignee= removes it" },
      { flag: "--reason=\"...\"", description: "Failure reason (when setting status to failing)" },
      { flag: "--run='<json>'", description: "Saved run settings (replaces the whole block): tier (light|standard|heavy), models (per-vendor pins), provider, permissionMode, review, reviewMode (off|self|pair), reviewVendor (claude|codex), reviewTier, reviewModels, reviewOptional, skipTestGate, maxTurns, tokenBudget, contextNotes. --run= or --run=null clears it" },
      { flag: "--force", description: "Override status transition rules" },
    ],
    examples: [
      { command: "rex update abc123 --run='{\"tier\":\"heavy\",\"review\":true}'", description: "Save a portable model tier and review on a task" },
      { command: "rex update abc123 --run='{\"tier\":\"heavy\",\"models\":{\"claude\":\"claude-opus-5-5\",\"codex\":\"gpt-6-astra\"}}'", description: "Also pin an exact model per vendor" },
      { command: "rex update abc123 --criterion=\"Rejects an empty password\" --criterion=\"Locks after 5 failures\"", description: "Replace a task's acceptance criteria" },
      { command: "rex update abc123 --blocked-by=t1,t2", description: "Make a task wait on two others" },
      { command: "rex update abc123 --blocked-by=", description: "Clear a task's dependencies" },
      { command: "rex update abc123 --run=null", description: "Remove a task's saved run settings" },
      { command: "rex update abc123 --status=completed", description: "Mark a task as done" },
      { command: "rex update abc123 --status=in_progress", description: "Start working on a task" },
      { command: "rex update abc123 --priority=critical --title=\"Urgent fix\"", description: "Update priority and title" },
      { command: "rex update CH-12 --prioritized", description: "List a v2 change first in the Inbox and Open changes" },
      { command: "rex update abc123 --assignee=\"Sterling H\"", description: "Assign a task so 'ndx work --mine' selects it" },
    ],
    related: ["add", "next"],
  },
  remove: {
    tool: "rex",
    command: "remove",
    summary: "remove an epic or task from the PRD",
    usage: [
      "rex remove epic <id> [dir]",
      "rex remove task <id> [dir]",
      "rex remove <id> [dir]",
    ],
    description:
      "Permanently removes an epic or task and all its descendants from the PRD tree.\n" +
      "When the level (epic/task) is omitted, it is auto-detected from the item.\n" +
      "An interactive confirmation prompt is shown before deletion (unless --yes\n" +
      "is passed or output is piped). Cleans up blockedBy references on remaining\n" +
      "items and detects parent auto-completions.\n" +
      "\n" +
      "WARNING: Removal is irreversible. Deleted items and all their descendants\n" +
      "are permanently erased from prd.json. Use 'rex status' to verify IDs and\n" +
      "review the subtree before removing.",
    sections: [
      {
        title: "Epic vs task removal",
        content:
          "epic    Deletes the epic and its entire subtree (features, tasks,\n" +
          "        and subtasks). Use when an initiative is cancelled or obsolete.\n" +
          "task    Deletes the task and its subtasks only. The parent feature\n" +
          "        and epic remain intact. If removing the task causes all\n" +
          "        siblings to be completed, the parent is auto-completed.\n" +
          "\n" +
          "Features and subtasks cannot be removed directly. Remove the\n" +
          "parent epic or task instead, or use 'rex prune' for completed\n" +
          "subtrees.",
      },
    ],
    options: [
      { flag: "--yes, -y", description: "Skip confirmation prompt (use in scripts)" },
      { flag: "--format=json", description: "Machine-readable output" },
    ],
    examples: [
      { command: "rex remove epic abc123", description: "Remove an epic and all descendants" },
      { command: "rex remove task def456", description: "Remove a task and its subtasks" },
      { command: "rex remove abc123", description: "Auto-detect level and remove" },
      { command: "rex remove task def456 --yes", description: "Remove without confirmation (scripting)" },
    ],
    related: ["update", "prune"],
  },
  log: {
    tool: "rex",
    command: "log",
    summary: "append an execution-log entry (the non-MCP route to append_log)",
    usage: 'rex log <event> [--item=<id>] [--detail="..."] [dir]',
    description:
      "Appends a structured entry to .rex/execution-log.jsonl. This is the same\n" +
      "write the append_log MCP tool performs, reached without a rex MCP server:\n" +
      "use it whenever the calling session has no MCP server connected (a\n" +
      "claude/codex CLI-provider run is the common case). Detail is truncated to\n" +
      "2,000 characters and the log rotates to execution-log.1.jsonl past 1 MB,\n" +
      "same as the MCP route.",
    options: [
      { flag: "--item=<id>", description: "Related PRD item ID" },
      { flag: "--detail=\"...\"", description: "Event details" },
      { flag: "--format=json", description: "Machine-readable output" },
    ],
    examples: [
      { command: "rex log task_started --item=abc123", description: "Log an event tied to a task" },
      { command: "rex log implementation_note --detail=\"Extracted shared writer\"", description: "Log a freeform note" },
      { command: "rex log task_completed --item=abc123 --format=json", description: "JSON output for scripting" },
    ],
    related: ["status"],
  },
  move: {
    tool: "rex",
    command: "move",
    summary: "reparent an item in the PRD tree",
    usage: "rex move <id> [options] [dir]",
    description:
      "Moves an item to a new parent, changing its position in the PRD hierarchy.\n" +
      "Validates that the move doesn't create cycles or violate level constraints.",
    options: [
      { flag: "--parent=<id>", description: "New parent ID (omit to move to root)" },
    ],
    examples: [
      { command: "rex move abc123 --parent=def456", description: "Move item under a new parent" },
      { command: "rex move abc123", description: "Move item to root level" },
    ],
    related: ["reshape"],
  },
  reshape: {
    tool: "rex",
    command: "reshape",
    summary: "LLM-powered PRD restructuring",
    usage: "rex reshape [options] [dir]",
    description:
      "Uses an LLM to analyze the current PRD and propose structural changes:\n" +
      "merges, splits, reparenting, title updates, and description improvements.\n\n" +
      "On a v2 PRD the change layer is restructured as above. Proposals on the\n" +
      "product layer move no file: accepted ones are drafted as one change whose\n" +
      "removed and added amendments describe the restructure, applied later with\n" +
      "'rex change apply'.",
    options: [
      { flag: "--dry-run", description: "Preview proposals without applying" },
      { flag: "--accept", description: "Auto-accept proposals without review" },
      { flag: "--model=<name>", description: "Override LLM model" },
      { flag: "--allow-on-branch", description: "Allow this whole-tree rewrite off the default branch" },
    ],
    examples: [
      { command: "rex reshape", description: "Interactive review of proposals" },
      { command: "rex reshape --dry-run", description: "Preview what would change" },
      { command: "rex reshape --accept .", description: "Apply all proposals automatically" },
    ],
    related: ["prune", "move"],
  },
  prune: {
    tool: "rex",
    command: "prune",
    summary: "remove completed subtrees",
    usage: "rex prune [options] [dir]",
    description:
      "Removes fully-completed branches from the PRD tree and archives them\n" +
      "to .rex/archive.json. Optionally runs a consolidation pass to clean\n" +
      "up remaining items.\n\n" +
      "On a v2 PRD only the change layer is pruned. The product layer is never\n" +
      "pruned: a product node is retired by a change's removed amendment.",
    options: [
      { flag: "--dry-run", description: "Preview what would be pruned" },
      { flag: "--smart", description: "Use LLM-assisted consolidation after pruning" },
      { flag: "--accept", description: "Auto-accept all changes without review" },
      { flag: "--yes, -y", description: "Skip confirmation prompt" },
      { flag: "--no-consolidate", description: "Skip the post-prune consolidation pass" },
      { flag: "--allow-on-branch", description: "Allow this whole-tree rewrite off the default branch" },
    ],
    examples: [
      { command: "rex prune", description: "Interactive prune with confirmation" },
      { command: "rex prune --dry-run", description: "Preview pruneable items" },
      { command: "rex prune --smart --yes .", description: "Smart prune without prompts" },
    ],
    related: ["reshape", "status"],
  },
  validate: {
    tool: "rex",
    command: "validate",
    summary: "check PRD integrity",
    usage: "rex validate [options] [dir]",
    description:
      "Runs schema validation, DAG cycle detection, and structural checks\n" +
      "against .rex/prd.json and config.json.",
    options: [
      { flag: "--format=json", description: "Machine-readable output" },
    ],
    examples: [
      { command: "rex validate", description: "Check PRD health" },
      { command: "rex validate --format=json .", description: "JSON output for CI integration" },
    ],
    related: ["fix", "report"],
  },
  fix: {
    tool: "rex",
    command: "fix",
    summary: "auto-fix common PRD issues",
    usage: "rex fix [options] [dir]",
    description:
      "Detects and repairs common validation issues such as missing timestamps,\n" +
      "broken parent references, and inconsistent status values.",
    options: [
      { flag: "--dry-run", description: "Preview fixes without applying" },
      { flag: "--format=json", description: "Machine-readable output" },
    ],
    examples: [
      { command: "rex fix", description: "Fix all detected issues" },
      { command: "rex fix --dry-run", description: "Preview what would be fixed" },
      { command: "rex fix --format=json .", description: "JSON output for scripting" },
    ],
    related: ["validate"],
  },
  usage: {
    tool: "rex",
    command: "usage",
    summary: "token usage analytics and cost estimation",
    usage: "rex usage [options] [dir]",
    description:
      "Shows detailed token consumption across all LLM operations, grouped\n" +
      "by command or time period, with cost estimates.",
    options: [
      { flag: "--group=day|week|month", description: "Group usage by time period" },
      { flag: "--since=<ISO>", description: "Filter usage after this timestamp" },
      { flag: "--until=<ISO>", description: "Filter usage before this timestamp" },
      { flag: "--format=tree|json", description: "Output format (default: tree)" },
    ],
    examples: [
      { command: "rex usage", description: "Show total token usage" },
      { command: "rex usage --group=week", description: "Usage grouped by week" },
      { command: "rex usage --since=2025-01-01 --format=json", description: "Filtered JSON output" },
    ],
    related: ["status"],
  },
  report: {
    tool: "rex",
    command: "report",
    summary: "generate JSON health report",
    usage: "rex report [options] [dir]",
    description:
      "Produces a structured health report including validation results,\n" +
      "level breakdowns, and completion stats. Designed for CI dashboards.",
    options: [
      { flag: "--fail-on-error", description: "Exit 1 if validation errors are found" },
      { flag: "--format=json", description: "Always outputs JSON (this flag is implicit)" },
    ],
    examples: [
      { command: "rex report", description: "Generate health report" },
      { command: "rex report --fail-on-error .", description: "Fail CI on validation errors" },
    ],
    related: ["validate"],
  },
  verify: {
    tool: "rex",
    command: "verify",
    summary: "run tests for acceptance criteria",
    usage: "rex verify [options] [dir]",
    description:
      "Maps acceptance criteria to test files and optionally executes tests\n" +
      "to validate task completion. The repository's test command runs only\n" +
      "once you have accepted its execution config with 'ndx trust accept .'.",
    options: [
      { flag: "--task=<id>", description: "Verify a specific task only" },
      { flag: "--dry-run", description: "Map criteria to tests without running them" },
      { flag: "--format=json", description: "Machine-readable output" },
    ],
    examples: [
      { command: "rex verify", description: "Verify all tasks" },
      { command: "rex verify --task=abc123", description: "Verify a specific task" },
      { command: "rex verify --dry-run .", description: "Preview test mapping without execution" },
    ],
    related: ["status"],
  },
  ready: {
    tool: "rex",
    command: "ready",
    summary: "mark items ready to work",
    usage: "rex ready [options] [dir]",
    description:
      "Marks an item ready when it has at least one automated or metric\n" +
      "requirement (own or inherited) and no open blocker on itself or any\n" +
      "ancestor. Items already completed, deferred, cancelled, or deleted\n" +
      "never qualify. Explains\n" +
      "why items that don't qualify don't. `ready` is never read by task\n" +
      "selection (`rex next`) — it is purely informational.",
    options: [
      { flag: "--item=<id>", description: "Evaluate and mark a single item only" },
      { flag: "--format=json", description: "Machine-readable output" },
    ],
    examples: [
      { command: "rex ready", description: "Evaluate and mark the whole tree" },
      { command: "rex ready --item=abc123", description: "Evaluate a single item" },
      { command: "rex ready --format=json .", description: "Machine-readable output for scripting" },
    ],
    related: ["next", "status"],
  },
  recommend: {
    tool: "rex",
    command: "recommend",
    summary: "get SourceVision-based recommendations",
    usage: "rex recommend [options] [dir]",
    description:
      "Reads SourceVision analysis findings and suggests new PRD items based on\n" +
      "code quality issues, architectural anti-patterns, and missing tests.\n" +
      "Requires .sourcevision/ to exist (run 'sourcevision analyze' first).\n" +
      "\n" +
      "Two workflows are available: acknowledge (suppress findings from future\n" +
      "output) and accept (create PRD items from recommendations).",
    sections: [
      {
        title: "Acknowledge vs accept",
        content:
          "--acknowledge    Marks findings as seen. Acknowledged findings are\n" +
          "                hidden from subsequent runs (use --show-all to\n" +
          "                reveal them). No PRD items are created.\n" +
          "--accept        Creates new PRD items from the recommendations.\n" +
          "                Each recommendation becomes a feature in the PRD\n" +
          "                with its findings as the description. Conflict\n" +
          "                detection prevents duplicate items.",
      },
      {
        title: "Selector syntax (--accept)",
        content:
          "--accept              Accept all recommendations (no selector)\n" +
          "--accept==all         Accept all recommendations (explicit)\n" +
          "--accept==.           Accept all recommendations (dot wildcard)\n" +
          "--accept==3           Accept only recommendation 3\n" +
          "--accept==1,4,5       Accept recommendations 1, 4, and 5\n" +
          "\n" +
          "Indices are 1-based and correspond to the numbered output shown\n" +
          "by 'rex recommend'. Range syntax (e.g. 1-3) is not supported;\n" +
          "use comma-separated indices instead.",
      },
    ],
    options: [
      { flag: "--accept[=all|=1,4,5]", description: "Accept all or selected recommendations into PRD as new items" },
      { flag: "--force", description: "Create items even when conflicts with existing PRD items are detected" },
      { flag: "--actionable-only", description: "Only include anti-patterns, suggestions, and move-file findings" },
      { flag: "--exclude-structural", description: "Skip structural findings (zone boundary opinions, file placement)" },
      { flag: "--show-all", description: "Include acknowledged findings in recommendation output" },
      { flag: "--acknowledge=<all|1,2>", description: "Acknowledge all or selected findings by index (hides from future runs)" },
      { flag: "--format=json", description: "Machine-readable output" },
    ],
    examples: [
      { command: "rex recommend", description: "Show recommendations (run first to see indices)" },
      { command: "rex recommend --accept", description: "Accept all recommendations into PRD" },
      { command: "rex recommend --accept==3", description: "Accept only recommendation 3" },
      { command: "rex recommend --accept==1,4,5 .", description: "Accept recommendations 1, 4, and 5" },
      { command: "rex recommend --accept==all --force", description: "Accept all, overriding conflicts" },
      { command: "rex recommend --acknowledge=all", description: "Acknowledge all findings (no PRD changes)" },
      { command: "rex recommend --show-all", description: "Include previously acknowledged findings" },
      { command: "rex recommend --format=json .", description: "JSON output for automation" },
    ],
    related: ["analyze", "status"],
  },
  analyze: {
    tool: "rex",
    command: "analyze",
    summary: "build PRD from project analysis",
    usage: "rex analyze [options] [dir]",
    description:
      "Scans the codebase (tests, docs, SourceVision output, package.json) and\n" +
      "uses an LLM to generate PRD proposals. Proposals are reviewed interactively\n" +
      "unless --accept is passed.\n" +
      "\n" +
      "Also available as: rex import",
    options: [
      { flag: "--accept", description: "Accept all proposals without review" },
      { flag: "--lite", description: "File-name-only scan (faster, less detail)" },
      { flag: "--guided", description: "Interactive spec builder for new projects" },
      { flag: "--no-llm", description: "Force algorithmic pipeline, skip LLM" },
      { flag: "--model=<name>", description: "Override LLM model" },
      { flag: "--file=<path>", description: "Import from a document (repeatable)" },
      { flag: "--chunk-size=<n>", description: "Proposals per page in interactive review" },
    ],
    examples: [
      { command: "rex analyze", description: "Scan and review proposals interactively" },
      { command: "rex analyze --accept .", description: "Auto-accept all proposals" },
      { command: "rex analyze --file=spec.md", description: "Generate PRD from a spec document" },
      { command: "rex analyze --guided", description: "Guided setup for a new project" },
    ],
    related: ["add", "recommend"],
  },
  export: {
    tool: "rex",
    command: "export",
    summary: "write the PRD to a portable JSON bundle or a prose document",
    usage: "rex export [--format=narrative] [--item=<id-or-slug>] --out=<path> [dir]",
    description:
      "Two renderings, selected by --format.\n" +
      "\n" +
      "bundle (default) serializes the PRD to a single JSON file that can be\n" +
      "carried to another machine and imported with 'rex import-bundle'. Item\n" +
      "ids, hierarchy, status, acceptance criteria, tags, dependencies and\n" +
      "attribution metadata are all preserved. The bundle is a transport\n" +
      "artifact, not PRD storage: it must be written outside .rex/ entirely,\n" +
      "and nothing in rex ever reads it as a backend.\n" +
      "\n" +
      "A v2 tree (product/ and changes/) exports as a v2 bundle carrying both\n" +
      "layers, whole: --item and narrative are not supported on one yet.\n" +
      "\n" +
      "--item=<id-or-slug> scopes the bundle to one epic, feature or task. The\n" +
      "scope is a closure rather than a filter: the item arrives with every\n" +
      "descendant beneath it, with the transitive blockedBy closure so no\n" +
      "dependency edge dangles on import, and with the ancestor containers\n" +
      "that place it back at its original depth. The export reports the\n" +
      "requested subtree and the closure's contribution separately, because a\n" +
      "scoped export can reach a long way past the item you named.\n" +
      "\n" +
      "narrative renders the PRD as prose Markdown for a stakeholder: epics\n" +
      "become sections with a goal and a rationale, features become described\n" +
      "capabilities, and acceptance criteria become sentences under \"How\n" +
      "we'll know it's done\". No ids, folder slugs or status codes appear.\n" +
      "Finished and deleted work is left out unless --include-completed asks\n" +
      "for it, and --item=<id-or-slug> narrows the document to one subtree.\n" +
      "\n" +
      "Narrative output is ONE-WAY: it cannot be imported back. Use the JSON\n" +
      "bundle whenever the PRD has to make a round trip.\n" +
      "\n" +
      "Not to be confused with 'ndx export', which publishes the static\n" +
      "dashboard. This command is also available as 'ndx prd export'.",
    options: [
      { flag: "--out=<path>", description: "Output path (required)" },
      { flag: "--format=narrative", description: "Render prose Markdown instead of the JSON bundle" },
      { flag: "--item=<id-or-slug>", description: "Scope to one item: its subtree, its blockers, and its ancestors" },
      { flag: "--include-completed", description: "Narrative only: keep finished work, for a retrospective" },
      { flag: "--format=json", description: "Print a JSON summary of the bundle export instead of a human line" },
    ],
    examples: [
      { command: "rex export --out=./prd-bundle.json", description: "Export the whole PRD" },
      { command: "rex export --item=checkout-overhaul --out=./checkout.json", description: "Carry one epic to another machine" },
      { command: "rex export --out=/tmp/prd.json --format=json .", description: "Export and report as JSON" },
      { command: "rex export --format=narrative --out=./prd.md", description: "Write a stakeholder document" },
      { command: "rex export --format=narrative --item=checkout-overhaul --out=./checkout.md", description: "Document one epic" },
    ],
    related: ["import-bundle"],
  },
  "import-bundle": {
    tool: "rex",
    command: "import-bundle",
    summary: "rebuild the PRD tree from a portable JSON bundle",
    usage: "rex import-bundle --in=<path.json> [options] [dir]",
    description:
      "Reconstructs .rex/prd_tree/ from a bundle written by 'rex export'. The\n" +
      "bundle is validated and version-checked before anything is written, and\n" +
      "the tree write runs under the PRD lock so it cannot interleave with\n" +
      "another writer.\n" +
      "\n" +
      "--merge (the default) is additive: local items keep their content and\n" +
      "placement, new bundle items are grafted on, and ids that already exist\n" +
      "with different content are reported rather than overwritten. --replace\n" +
      "discards the local tree and needs --yes when not on a terminal.\n" +
      "\n" +
      "The tree is snapshotted before the write, so 'rex restore' can undo an\n" +
      "import; on --replace the discarded items are also kept in .rex/archive.json.\n" +
      "\n" +
      "A v2 tree (product/ and changes/) accepts both bundle formats: a v2\n" +
      "bundle carries both layers, a v1 bundle lands in the change layer and\n" +
      "its --replace replaces that layer only. A v1 tree accepts v1 bundles\n" +
      "only. 'rex restore' does not cover a v2 tree, so --replace on one needs\n" +
      "--no-snapshot.\n" +
      "\n" +
      "Named 'import-bundle' because 'rex import' is an alias for 'rex analyze'.\n" +
      "Also available as 'ndx prd import'.",
    options: [
      { flag: "--in=<path>", description: "Bundle input path (required)" },
      { flag: "--replace", description: "Overwrite the tree with the bundle instead of merging" },
      { flag: "--yes, -y", description: "Skip the --replace confirmation prompt" },
      { flag: "--no-snapshot", description: "Skip the pre-import snapshot ('rex restore' cannot undo the import)" },
      { flag: "--allow-on-branch", description: "Allow --replace's whole-tree rewrite off the default branch" },
      { flag: "--format=json", description: "Print a JSON summary instead of human output" },
    ],
    examples: [
      { command: "rex import-bundle --in=./prd-bundle.json", description: "Merge a bundle into the local PRD" },
      { command: "rex import-bundle --in=./prd-bundle.json --replace --yes", description: "Replace the local PRD outright" },
    ],
    related: ["export"],
  },
  codeowners: {
    tool: "rex",
    command: "codeowners",
    summary: "generate CODEOWNERS files from the product layer's stewards",
    usage: "rex codeowners [--check] [dir]",
    description:
      "Writes CODEOWNERS (GitHub) and .bitbucket/CODEOWNERS (Bitbucket) from the\n" +
      "stewards in the product layer: the root product/index.md list is the\n" +
      "default and an area's own stewards replace it for that area's folder.\n" +
      "One rule per area (its folder, or its <slug>.md while it has no children),\n" +
      "so a change that only touches the root header\n" +
      "or the change layer matches no rule.\n\n" +
      "Opt-in: does nothing unless .rex/config.json sets \"codeOwners\": true.\n" +
      "Re-run after editing stewards; unchanged files are left alone.\n\n" +
      "Emails go in both files. A @org/team handle is GitHub syntax, so the\n" +
      "Bitbucket file omits it and a warning names it.",
    options: [
      { flag: "--check", description: "Write nothing; exit non-zero when a file is missing or stale" },
    ],
    examples: [
      { command: "rex codeowners", description: "Regenerate both files" },
      { command: "rex codeowners --check", description: "Fail in CI when the files lag the stewards" },
    ],
    related: ["validate", "status"],
  },
  release: {
    tool: "rex",
    command: "release",
    summary: "stamp shippedIn on the changes a release ships",
    usage: "rex release stamp <version> [--dry-run] [--format=json] [dir]",
    description:
      "Stamps shippedIn: <version> on every change that is finished (completed\n" +
      "or applied), unstamped, landed on main, and not yet in any release tag.\n" +
      "Landing is read from git: release tags, ancestry and N-DX-Item trailers.\n" +
      "A stamped change is never restamped, so a re-run changes nothing. A\n" +
      "finished change that has not landed is listed and left unstamped.\n\n" +
      "Under rex.applyOn \"release\", completed changes awaiting apply are\n" +
      "applied first, then stamped. A refused apply fails the command.\n\n" +
      "<version> is X.Y.Z or vX.Y.Z (stored as X.Y.Z); prereleases are refused.\n" +
      "On a v1 tree, or with no rex directory, it prints that there is nothing\n" +
      "to stamp and succeeds without running git.\n\n" +
      "Needs full git history (fetch-depth: 0 on a CI checkout).",
    options: [
      { flag: "--dry-run", description: "Report what would be applied and stamped; write nothing" },
      { flag: "--format=json", description: "Print the report as JSON (version, applied, stamped, skipped)" },
    ],
    examples: [
      { command: "rex release stamp 1.4.0", description: "Stamp the changes shipping in 1.4.0" },
      { command: "rex release stamp v1.4.0 --dry-run", description: "Preview the stamp" },
    ],
    related: ["status"],
  },
  "tree-diff": {
    tool: "rex",
    command: "tree-diff",
    summary: "compare two PRD trees",
    usage: "rex tree-diff [options] [dir]",
    description:
      "Diffs two versions of the PRD tree by item id into added, changed,\n" +
      "completed, moved and removed, each with the item's ancestor chain.\n\n" +
      "With no flags it compares this checkout's working tree against the\n" +
      "default branch — 'what has this branch done to the PRD'. Name commits\n" +
      "with --from/--to, or compare two checkouts on disk with --against.\n\n" +
      "Read-only: takes no PRD lock and writes nothing, so it is safe to run\n" +
      "while another command is writing the tree.\n\n" +
      "Because the diff is by id, an item that was reparented is reported once\n" +
      "as 'moved' rather than twice as a removal and an addition. Categories\n" +
      "overlap: a task added and finished on this branch is both added and\n" +
      "completed.\n\n" +
      "When either side is a v2 tree, a product map section lists the\n" +
      "capabilities and constraints added, modified (title, statement or\n" +
      "capability criteria) and retired beside the change list. A v1 tree has no\n" +
      "product layer and no such section.\n\n" +
      "--format=markdown writes the report as a pull-request comment: plain\n" +
      "CommonMark with no host-specific syntax, for any CI to post.",
    options: [
      { flag: "--from=<ref>", description: "Baseline commit (default: the default branch)" },
      { flag: "--to=<ref>", description: "Target commit (default: the working tree)" },
      { flag: "--against=<dir>", description: "Compare against another checkout's tree instead of a commit" },
      { flag: "--json", description: "Machine-readable output (same as --format=json)" },
      { flag: "--format=markdown", description: "Pull-request comment as host-neutral Markdown" },
      { flag: "--out=<file>", description: "Write the report to a file instead of stdout (not inside the PRD storage directory)" },
    ],
    examples: [
      { command: "rex tree-diff --format=markdown --out=prd-diff.md", description: "Write the PR comment for a CI step to post" },
      { command: "rex tree-diff", description: "What this branch changed, against the default branch" },
      { command: "rex tree-diff --from=v0.7.0 --to=HEAD", description: "Compare two commits" },
      { command: "rex tree-diff --against=../main-checkout", description: "Compare this worktree against its anchor" },
      { command: "rex tree-diff --json", description: "JSON for a CI summary or the dashboard" },
    ],
    related: ["status", "validate", "export"],
  },
  reorganize: {
    tool: "rex",
    command: "reorganize",
    summary: "detect and fix structural issues in the PRD",
    usage: "rex reorganize [options] [dir]",
    description:
      "Analyzes the PRD tree using both programmatic detectors and LLM reasoning.\n" +
      "Programmatic: orphaned features, near-duplicates, oversized/undersized containers.\n" +
      "LLM: semantic merge, update, reparent, split, and obsolete proposals.\n" +
      "Use --fast to skip LLM analysis for quick structural checks only.\n\n" +
      "On a v2 PRD the change layer is analyzed and fixed as above. The product\n" +
      "layer's structural issues are reported only; --accept never applies them.",
    options: [
      { flag: "--accept", description: "Apply all low-risk structural proposals" },
      { flag: "--accept=<ids>", description: "Apply specific structural proposals by ID (comma-separated)" },
      { flag: "--accept=all", description: "Apply structural (low-risk) + all LLM proposals" },
      { flag: "--accept-llm", description: "Apply all LLM proposals" },
      { flag: "--accept-llm=<ids>", description: "Apply specific LLM proposals by display index" },
      { flag: "--fast", description: "Programmatic analysis only (no LLM call)" },
      { flag: "--model=<model>", description: "LLM model to use for analysis" },
      { flag: "--include-completed", description: "Include completed items in similarity analysis" },
      { flag: "--format=json", description: "Machine-readable output" },
      { flag: "--allow-on-branch", description: "Allow this whole-tree rewrite off the default branch" },
    ],
    examples: [
      { command: "rex reorganize", description: "Detect issues and show all proposals" },
      { command: "rex reorganize --fast", description: "Structural analysis only (no LLM)" },
      { command: "rex reorganize --accept", description: "Apply low-risk structural proposals" },
      { command: "rex reorganize --accept-llm", description: "Apply all LLM proposals" },
      { command: "rex reorganize --accept=all", description: "Apply structural + LLM proposals" },
      { command: "rex reorganize --accept-llm=1,3", description: "Apply LLM proposals 1 and 3" },
    ],
    related: ["health", "prune", "reshape"],
  },
  health: {
    tool: "rex",
    command: "health",
    summary: "show structure health score",
    usage: "rex health [options] [dir]",
    description:
      "Computes a multi-dimensional health score (0–100) for the PRD structure.\n" +
      "Evaluates depth (items at correct nesting), balance (even distribution),\n" +
      "granularity (task quality), completeness (metadata coverage), and\n" +
      "staleness (stale in-progress items). Includes up to 3 improvement suggestions.\n\n" +
      "On a v2 tree (product/ and changes/) it runs the tree rules instead and lists their\n" +
      "findings, including a capability over rex.structureHealth.maxCriteriaPerCapability\n" +
      "capability criteria (own plus inherited; default 15).",
    options: [
      { flag: "--format=json", description: "Machine-readable output" },
    ],
    examples: [
      { command: "rex health", description: "Show health score with dimension breakdown" },
      { command: "rex health --format=json .", description: "JSON output for CI dashboards" },
    ],
    related: ["reorganize", "report", "validate"],
  },
  "migrate-plan": {
    tool: "rex",
    command: "migrate-plan",
    summary: "plan the v1 → v2 migration and write it out for review",
    usage: "rex migrate-plan --out=<path.json> [--summary=<path.md>] [--rules-only] [dir]",
    description:
      "Classifies every v1 item into the v2 product and change layers and writes\n" +
      "the proposal to two files: the JSON plan, keyed by v1 item id, which the\n" +
      "apply step will read, and a Markdown summary for a person to review.\n" +
      "\n" +
      "Nothing is written to the PRD. Planning is a pure read, and the two\n" +
      "output files are the only artifacts. Both must sit outside the rex\n" +
      "directory, for the reason 'rex export' refuses it: a JSON document at\n" +
      ".rex/prd.json would be read as the PRD on a checkout without the tree.\n" +
      "\n" +
      "Re-planning reads the plan already at --out and reuses every model\n" +
      "answer whose item, question and model still match, so an unchanged tree\n" +
      "is re-planned without asking anything — and, because the earlier cut\n" +
      "time is reused too, into a byte-identical file. That is also the retry\n" +
      "path after a model error: the pass is recorded incomplete, the answers\n" +
      "already paid for are kept, and the next run continues from them.\n" +
      "\n" +
      "Which models run follows rex.placement.models (text by default); Jev\n" +
      "reviews the plan unless --no-jev-review, and is skipped with a warning\n" +
      "when there is no TypeSafe key. A text-only placement suggests rather\n" +
      "than places: under autoAccept 'agree' a held change stays held with the\n" +
      "suggestion recorded. --rules-only turns every model off, which makes\n" +
      "the run free and fully deterministic.\n" +
      "\n" +
      "This command is also available as 'ndx migrate --plan'.",
    options: [
      { flag: "--out=<path>", description: "Where to write the JSON plan (required)" },
      { flag: "--summary=<path>", description: "Where to write the Markdown summary (default: --out with .md)" },
      { flag: "--rules-only", description: "Run the rules alone: no model calls, no cost" },
      { flag: "--no-jev-review", description: "Skip the Jev review pass" },
      { flag: "--model=<model>", description: "Pin the text tier's model for both placement and spec drafting" },
      { flag: "--cut-at=<iso>", description: "Cut time the plan records (default: the earlier plan's, else now)" },
      { flag: "--migration=<id>", description: "Migration to plan (default: v1-to-v2)" },
      { flag: "--format=json", description: "Print a JSON report instead of human lines" },
    ],
    examples: [
      { command: "rex migrate-plan --rules-only --out=./migration-plan.json", description: "A free, deterministic first look" },
      { command: "rex migrate-plan --out=./migration-plan.json", description: "Plan with the configured models" },
      { command: "rex migrate-plan --out=./migration-plan.json", description: "Re-run after a model error to continue from the recorded answers" },
    ],
    related: ["migrate-apply", "migrate-to-folder-tree", "export", "validate"],
  },
  "migrate-diff": {
    tool: "rex",
    command: "migrate-diff",
    summary: "compare two migration plans in words",
    usage: "rex migrate-diff --before=<plan.json> --after=<plan.json>",
    description: "Lists added, dropped, moved and changed v1-to-v2 plan entries in sentences,\n" +
      "with counts per kind and corrupt metadata counted once. Reads only the two\n" +
      "plan files; it does not need a PRD, write state or call a model.\n" +
      "Cut time, source digest, code evidence metadata, object key order, cached\n" +
      "model answers and spelled-out defaults alone are ignored; entry decisions,\n" +
      "summary decisions and completion are compared.",
    options: [
      { flag: "--before=<path>", description: "Earlier JSON migration plan (required)" },
      { flag: "--after=<path>", description: "Later JSON migration plan (required)" },
    ],
    examples: [{ command: "rex migrate-diff --before=old.json --after=new.json", description: "Review what re-planning changed" }],
    related: ["migrate-plan", "migrate-apply"],
  },
  "migrate-apply": {
    tool: "rex",
    command: "migrate-apply",
    summary: "apply a reviewed v1 → v2 migration plan",
    usage: "rex migrate-apply --plan=<path.json> [--dry-run] [dir]",
    description:
      "Writes the v2 product and change layers from the plan 'rex migrate-plan'\n" +
      "wrote and removes the v1 folder tree, in one PRD transaction. The tree\n" +
      "is read as it is now: items newer than the plan, or moved since, are\n" +
      "re-fitted or held for the Inbox. Every v1 id is checked before anything\n" +
      "is written and again on the tree read back.\n" +
      "\n" +
      "--plan is required on a v1 tree. On a tree already v2 it reports so and\n" +
      "exits zero, removing v1 files beside it only when they are what an\n" +
      "interrupted apply left: they match the plan's source or, with no plan,\n" +
      "every id they hold is in the v2 tree. Any other prd_tree/ is refused and\n" +
      "kept, naming the ids to re-capture.\n" +
      "\n" +
      "--dry-run runs the same refusals, writes and reads back the tree in a\n" +
      "temporary directory, and prints per v1 kind what its items become, what\n" +
      "is held for the Inbox and what is dropped. It writes nothing.\n" +
      "\n" +
      "This command is also available as 'ndx migrate --apply'.",
    options: [
      { flag: "--plan=<path>", description: "The JSON plan 'rex migrate-plan' wrote (required on a v1 tree)" },
      { flag: "--dry-run", description: "Rehearse the apply and report; write nothing" },
    ],
    examples: [
      { command: "rex migrate-apply --plan=./migration-plan.json --dry-run", description: "See what apply would do" },
      { command: "rex migrate-apply --plan=./migration-plan.json", description: "Apply the reviewed plan" },
    ],
    related: ["migrate-plan", "health"],
  },
  "migrate-to-folder-tree": {
    tool: "rex",
    command: "migrate-to-folder-tree",
    summary: `migrate legacy PRD formats to the .rex/${PRD_TREE_DIRNAME}/ folder-tree format`,
    usage: "rex migrate-to-folder-tree [dir] [--yes]",
    description:
      `Migrates PRD from legacy formats (markdown or JSON) to the canonical folder-tree format at .rex/${PRD_TREE_DIRNAME}/.\n` +
      "Uses slug-based directory names at all four hierarchy levels.\n\n" +
      "After a successful migration, prompts to delete legacy files.\n" +
      "Pass --yes to auto-confirm deletion.\n\n" +
      `Idempotent: re-running on an already-migrated project (where .rex/${PRD_TREE_DIRNAME}/ exists) is a no-op.\n` +
      "Prints a summary of item counts per PRD level and folders/files created.",
    options: [
      { flag: "--yes, -y", description: "Auto-confirm deletion of legacy files" },
      { flag: "--allow-on-branch", description: "Allow this whole-tree rewrite off the default branch" },
    ],
    examples: [
      { command: "rex migrate-to-folder-tree", description: "Migrate and prompt to delete legacy files" },
      { command: "rex migrate-to-folder-tree --yes", description: "Migrate and auto-delete legacy files" },
      { command: "rex migrate-to-folder-tree ./my-project", description: "Migrate a specific project" },
    ],
    related: ["init", "status", "validate"],
  },
  "migrate-to-md": {
    tool: "rex",
    command: "migrate-to-md",
    summary: "DEPRECATED: create markdown PRD from an existing JSON source",
    usage: "rex migrate-to-md [dir]",
    description:
      "DEPRECATED: This command migrates from .rex/prd.json to a legacy markdown format.\n" +
      "The folder-tree format (.rex/prd_tree/) is now the recommended migration target.\n" +
      "Use 'rex migrate-to-folder-tree' instead for new projects.",
    options: [
      { flag: "--allow-on-branch", description: "Allow this whole-tree rewrite off the default branch" },
    ],
    examples: [
      { command: "rex migrate-to-md", description: "Migrate to markdown in the current project (deprecated)" },
      { command: "rex migrate-to-md ./my-project", description: "Migrate to markdown in a specific project (deprecated)" },
    ],
    related: ["init", "validate", "status"],
  },
  "migrate-slugs": {
    tool: "rex",
    command: "migrate-slugs",
    summary: "re-serialise the PRD tree at the current slug rule",
    usage: "rex migrate-slugs [options] [dir]",
    description:
      `Rewrites every path in .rex/${PRD_TREE_DIRNAME}/ at the slug rule this build\n` +
      `implements: ${SLUG_RULE_SUMMARY} on the same\n` +
      "40-character base slug — the normalised title, truncated at a word\n" +
      "boundary. Two titles that share their first 40 characters both get a\n" +
      "suffix.\n" +
      "\n" +
      "It encodes no rule of its own. The mechanics are a round-trip — load the\n" +
      "tree, save it back — so it follows the serializer automatically and renames\n" +
      "only the entries the current rule puts somewhere else. That makes it the\n" +
      "right command both for a single path whose title was edited without the\n" +
      "file being renamed, and for a whole tree written under a superseded rule.\n" +
      "It is the only command allowed past the write-time slug guard.\n" +
      "\n" +
      "Idempotent: a second run finds every entry already canonical and changes\n" +
      "nothing. Refuses a tree written under a *newer* rule rather than rewriting\n" +
      "it backwards. Snapshots first, so 'rex restore' can undo it, and verifies\n" +
      "the rename was lossless by reading the tree back.\n" +
      "\n" +
      "v1 folder trees only. A v2 tree's slugs are frozen, and this command\n" +
      "answers \"No PRD tree found\" there before any v2 check runs — use\n" +
      "'ndx migrate' to move a v1 tree to v2.",
    options: [
      { flag: "--allow-on-branch", description: "Run off the default branch; only paths the current rule moves are renamed" },
      { flag: "--no-snapshot=true", description: "Skip the pre-migration snapshot" },
      { flag: "--format=json", description: "Report counts as JSON instead of prose" },
    ],
    examples: [
      { command: "rex migrate-slugs", description: "Bring every path onto the current rule" },
      { command: "rex migrate-slugs --format=json", description: "Report what moved, for a script or a CI gate" },
      { command: "rex migrate-slugs ./my-project", description: "Migrate a specific project" },
    ],
    related: ["validate", "restore", "migrate-to-folder-tree"],
  },
  mcp: {
    tool: "rex",
    command: "mcp",
    summary: "start MCP server for AI tool integration",
    usage: "rex mcp [dir]",
    description:
      "Starts a Model Context Protocol (MCP) server over stdio for integration\n" +
      "with AI coding assistants like Claude Code. Exposes tools for PRD\n" +
      "management: status, next task, add, update, validate, analyze, recommend.",
    examples: [
      { command: "rex mcp", description: "Start MCP server in current directory" },
      { command: "rex mcp /path/to/project", description: "Start MCP server for a specific project" },
    ],
    related: [],
  },
};

// Point the import alias at analyze's definition
COMMAND_DEFS["import"] = COMMAND_DEFS["analyze"];

/** Related commands for each rex command (shown as "See also"). */
const RELATED_COMMANDS: Record<string, string[]> = {
  init: ["status", "analyze"],
  status: ["next", "usage"],
  next: ["status", "update"],
  add: ["analyze", "update"],
  update: ["add", "next"],
  remove: ["update", "prune"],
  move: ["reshape"],
  reshape: ["prune", "move"],
  prune: ["reshape", "status"],
  validate: ["fix", "report"],
  fix: ["validate"],
  usage: ["status"],
  report: ["validate"],
  verify: ["status"],
  ready: ["next", "status"],
  log: ["status"],
  recommend: ["analyze", "status"],
  analyze: ["add", "recommend"],
  import: ["add", "recommend"],
  reorganize: ["health", "prune", "reshape"],
  health: ["reorganize", "report", "validate"],
  "migrate-to-md": ["init", "validate", "status"],
  "migrate-to-folder-tree": ["init", "status", "validate"],
  product: ["change", "add", "health"],
  change: ["product", "add", "health"],
  branch: ["change", "next", "status"],
  mcp: [],
};

/**
 * Get the help text for a command without printing it.
 * Returns null if the command has no dedicated help.
 */
export function getCommandHelp(command: string): string | null {
  const def = COMMAND_DEFS[command];
  if (!def) return null;

  // Use the definition's related commands, falling back to the RELATED_COMMANDS map
  const related = def.related && def.related.length > 0
    ? def.related
    : RELATED_COMMANDS[command];

  // Build a copy with the related commands resolved
  const fullDef: HelpDefinition = {
    ...def,
    related: related && related.length > 0 ? related : undefined,
  };

  return formatHelp(fullDef);
}

/**
 * Show command-specific help. Returns true if help was shown, false if
 * the command has no dedicated help (caller should fall back to general usage).
 */
export function showCommandHelp(command: string): boolean {
  const text = getCommandHelp(command);
  if (!text) return false;
  console.log(text);
  return true;
}
