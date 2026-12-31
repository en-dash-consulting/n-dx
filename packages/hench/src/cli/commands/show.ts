import type { PersistedRuntimeEvent } from "../../schema/index.js";
import { loadRun, saveRun } from "../../store/runs.js";
import { resolveHenchPaths } from "../../store/paths.js";
import { info, result } from "../output.js";
import { colorStatus } from "../../prd/llm-gateway.js";
import { lookupTaskInRex, formatTaskLine } from "./task-lookup.js";
import { formatTokenReport } from "../token-logging.js";
import { formatSessionDecision } from "../session-report.js";
import { formatRunReviewStatus } from "../../agent/analysis/adversarial-review.js";
import { formatRunQuickReviewStatus } from "../../agent/analysis/quick-review.js";
import { repointRun, formatRunRepointReport } from "../../store/repoint-runs.js";
import { describeValidationSlotTiming, describeTestGate } from "../../process/validation-run.js";

/** The queue/execution split of a run that took the validation slot; undefined for one that did not. */
export function formatSlotTiming(timing: { queueMs?: number; executionMs?: number }): string | undefined {
  if (timing.queueMs === undefined || timing.executionMs === undefined) return undefined;
  return describeValidationSlotTiming({ queueMs: timing.queueMs, executionMs: timing.executionMs });
}

export async function cmdShow(
  dir: string,
  runId: string,
  flags: Record<string, string>,
): Promise<void> {
  const henchDir = resolveHenchPaths(dir).henchDir;
  const run = await loadRun(henchDir, runId);

  // --events mode: display the event stream and exit
  if (flags.events !== undefined) {
    if (!run.events || run.events.length === 0) {
      result(`Run ${run.id}: no events recorded.`);
      info("Events are only captured when useEventPipeline is enabled in hench config.");
      return;
    }

    result(`Run: ${run.id}`);
    result(`Events (${run.events.length}):\n`);
    for (const event of run.events) {
      result(formatEvent(event));
    }
    return;
  }

  if (flags.format === "json") {
    result(JSON.stringify(run, null, 2));
    return;
  }

  // --repoint mode: find where this run's commits went after a rewrite.
  // Read-only unless --write is passed, so the default answers "what moved?"
  // without touching the record.
  if (flags.repoint !== undefined) {
    const { run: updated, report } = await repointRun(run, {
      repoDir: dir,
      ...(flags.ref ? { ref: flags.ref } : {}),
    });

    if (flags.format === "json") {
      result(JSON.stringify(report, null, 2));
    } else {
      for (const line of formatRunRepointReport(report)) result(line);
    }

    if (flags.write === undefined) {
      if (report.moved.length > 0) info("\nNothing written. Re-run with --write to update the record.");
      return;
    }
    if (report.moved.length === 0) {
      info("\nNothing to write.");
      return;
    }
    await saveRun(henchDir, updated);
    info(`\nUpdated ${report.moved.length} SHA(s) on run ${run.id}.`);
    return;
  }

  // Check if the task still exists in rex
  const taskLookup = await lookupTaskInRex(dir, run.taskId);
  const taskLine = formatTaskLine(run.taskTitle, run.taskId, taskLookup.exists);

  result(`Run: ${run.id}`);
  result(`Task: ${taskLine}`);
  info(`Model: ${run.model}`);
  result(`Status: ${colorStatus(run.status)}`);
  if (run.actor) info(`Actor: ${run.actor}${run.host ? ` @ ${run.host}` : ""}`);
  info(`Started: ${run.startedAt}`);
  if (run.finishedAt) info(`Finished: ${run.finishedAt}`);
  info(`Turns: ${run.turns}`);
  // formatTokenReport carries the cache halves itself — `show` used to print
  // its own Cache line here, which is where `ndx work`'s run summary diverged
  // from it and lost them.
  info(formatTokenReport(run.tokenUsage, run.tokens?.cachedProvenance));
  if (run.session) info(formatSessionDecision(run.session));
  if (run.readOnlyRefusal) {
    info(`Read-only refusal: ${run.readOnlyRefusal.reason} — re-spawned once cold`);
  }

  // Whether this run was reviewed, next to the status it qualifies. The run
  // record is the only copy that outlives the terminal, so a run that was
  // never reviewed has to say so here or it reads as one that was.
  for (const line of formatRunQuickReviewStatus(run.quickReview, run.id)) result(line);
  for (const line of formatRunReviewStatus(run.review, run.id)) result(line);

  if (run.summary) {
    info(`\nSummary:\n${run.summary}`);
  }

  if (run.error) {
    result(`\nError:\n${run.error}`);
  }

  // Structured summary
  const ss = run.structuredSummary;
  if (ss) {
    info(`\nStructured Summary:`);
    info(`  Files changed (${ss.counts.filesChanged}): ${ss.filesChanged.join(", ") || "none"}`);
    info(`  Files read (${ss.counts.filesRead}): ${ss.filesRead.join(", ") || "none"}`);
    info(`  Commands executed: ${ss.counts.commandsExecuted}`);
    info(`  Tests run: ${ss.counts.testsRun}`);
    info(`  Tool calls total: ${ss.counts.toolCallsTotal}`);

    if (ss.testsRun.length > 0) {
      info(`\n  Tests:`);
      for (const t of ss.testsRun) {
        const icon = t.passed ? "✓" : "✗";
        info(`    ${icon} ${t.command} (${t.durationMs}ms)`);
      }
    }

    if (ss.commandsExecuted.length > 0) {
      info(`\n  Commands:`);
      for (const c of ss.commandsExecuted) {
        const icon = c.exitStatus === "ok" ? "✓" : c.exitStatus === "blocked" ? "⊘" : "✗";
        info(`    ${icon} ${c.command} [${c.exitStatus}] (${c.durationMs}ms)`);
      }
    }

    if (ss.postRunTests) {
      const pt = ss.postRunTests;
      info(`\n  Post-Task Tests:`);
      if (pt.ran) {
        const icon = pt.passed ? "✓" : "✗";
        const scope = pt.targetedFiles.length > 0
          ? `${pt.targetedFiles.length} targeted file(s)`
          : "full suite";
        info(`    ${icon} ${pt.command ?? "unknown"} [${scope}] (${pt.durationMs ?? 0}ms)`);
        if (pt.targetedFiles.length > 0) {
          for (const f of pt.targetedFiles) {
            info(`      → ${f}`);
          }
        }
      } else {
        info(`    ⊘ Not run: ${pt.error ?? "unknown reason"}`);
      }
      const ptSlot = formatSlotTiming(pt);
      if (ptSlot) info(`    ${ptSlot}`);
    }
  }

  if (run.testGate) info("\nTest gate: " + describeTestGate(run.testGate));

  // Runtime diagnostics snapshot
  const diag = run.diagnostics;
  if (diag) {
    info(`\nDiagnostics:`);
    if (diag.vendor) info(`  Vendor: ${diag.vendor}`);
    info(`  Parse mode: ${diag.parseMode}`);
    if (diag.sandbox) info(`  Sandbox: ${diag.sandbox}`);
    if (diag.approvals) info(`  Approvals: ${diag.approvals}`);
    info(`  Token status: ${diag.tokenDiagnosticStatus}`);
    if (diag.notes.length > 0) {
      info(`  Notes: ${diag.notes.join(", ")}`);
    }
    if (diag.promptSections && diag.promptSections.length > 0) {
      info(`  Prompt sections:`);
      for (const ps of diag.promptSections) {
        info(`    ${ps.name}: ${ps.byteLength} bytes`);
      }
    }
  }

  if (run.toolCalls.length > 0) {
    info(`\nTool Calls (${run.toolCalls.length}):`);
    for (const call of run.toolCalls) {
      const inputStr = JSON.stringify(call.input).slice(0, 80);
      info(`  [${call.turn}] ${call.tool}(${inputStr}) — ${call.durationMs}ms`);
      if (call.output.startsWith("[GUARD]") || call.output.startsWith("[ERROR]")) {
        info(`       ${call.output.slice(0, 120)}`);
      }
    }
  }

  // Per-turn token breakdown
  if (run.turnTokenUsage && run.turnTokenUsage.length > 0) {
    info(`\nToken Usage Per Turn (${run.turnTokenUsage.length}):`);
    for (const t of run.turnTokenUsage) {
      const turnTotal = t.input + t.output;
      let line = `  [${t.turn}] ${t.input} in / ${t.output} out (${turnTotal})`;
      if (t.cacheCreationInput || t.cacheReadInput) {
        line += ` cache: ${t.cacheCreationInput ?? 0}c/${t.cacheReadInput ?? 0}r`;
      }
      info(line);
    }
  }

  // Event count hint (when events are present but not displayed)
  if (run.events && run.events.length > 0) {
    info(`\nEvents: ${run.events.length} captured (use --events to display)`);
  }
}

/**
 * Format a persisted runtime event into a human-readable string for display.
 * Handles all event types: assistant, tool_use, tool_result, token_usage, failure, completion.
 */
export function formatEvent(event: PersistedRuntimeEvent): string {
  const prefix = `[${event.turn}] ${event.vendor}:`;

  switch (event.type) {
    case "assistant":
      // Truncate long text at 200 chars
      const text = event.text || "";
      const truncated = text.length > 200 ? text.slice(0, 200) + "..." : text;
      return `${prefix} assistant — "${truncated}"`;

    case "tool_use":
      const toolName = event.toolCall?.tool || "unknown";
      return `${prefix} tool_use — ${toolName}`;

    case "tool_result":
      const resultTool = event.toolResult?.tool || "unknown";
      const duration = event.toolResult?.durationMs ? `${event.toolResult.durationMs}ms` : "?ms";
      return `${prefix} tool_result — ${resultTool} (${duration})`;

    case "token_usage":
      const input = event.tokenUsage?.input ?? 0;
      const output = event.tokenUsage?.output ?? 0;
      return `${prefix} token_usage — ${input} in / ${output} out`;

    case "completion":
      const summary = event.completionSummary || "no summary";
      return `${prefix} completion — ${summary}`;

    case "failure":
      const category = event.failure?.category || "unknown";
      const message = event.failure?.message || "no details";
      return `${prefix} failure [${category}] — ${message}`;

    default:
      return `${prefix} unknown event type`;
  }
}
