/**
 * `ndx work`'s offer to turn the sandbox off, made on a terminal before an
 * unattended run that the sandbox gate would stop.
 *
 * The gate (`assertSandboxReady`) refuses an unattended run where no OS
 * sandbox is usable, which on Windows is every run. Its message names the
 * file and the command; on a terminal this goes one step further and offers
 * to make the change, saying which file it writes and what that means. A yes
 * writes `"sandbox": { "mode": "off" }` to `.n-dx.local.json`, creating the
 * file when it is missing, and the run carries on. Anything else leaves the
 * gate to stop the run with its full message.
 *
 * Never asked without a terminal, under CI, with `--yes`, for JSON output or
 * on a dry run: there the gate's message is the whole answer.
 */

import { createInterface } from "node:readline";
import { locateSandboxSwitch, writeSandboxMode } from "../prd/llm-gateway.js";
import { resolveSandboxPosture } from "../guard/index.js";
import type { SandboxPosture } from "../guard/index.js";
import { hearClosedTerminal } from "../process/careful-stop.js";
import { runningInCI } from "./slug-migration-offer.js";

export interface SandboxOfferDeps {
  /** Defaults to this host's posture for `dir`. */
  posture?: SandboxPosture;
  /** Defaults to stdin and stdout both being terminals. */
  isTTY?: boolean;
  /** Defaults to the `CI` environment variable. */
  inCI?: boolean;
  /** Defaults to a y/N question on the terminal. */
  prompt?: (question: string) => Promise<boolean>;
  /** Defaults to `console.log`. */
  print?: (line: string) => void;
  /** Defaults to {@link writeSandboxMode}. */
  write?: typeof writeSandboxMode;
  /** Defaults to {@link locateSandboxSwitch}. */
  locate?: typeof locateSandboxSwitch;
}

export interface SandboxOfferOptions {
  /** True for `--auto`, `--loop` and `--epic-by-epic`: the runs the gate applies to. */
  unattended: boolean;
  /** False when the gate cannot apply to this invocation (a vendor CLI that confines itself). */
  gateApplies: boolean;
  /** `--yes`, `--dry-run` or `--format=json`: no question is asked. */
  nonInteractive: boolean;
}

/** `"off"` when the user said yes and the setting was written; `"left"` otherwise. */
export type SandboxOfferOutcome = "off" | "left";

async function askYesNo(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  hearClosedTerminal(rl);
  const answer = await new Promise<string>((res) => {
    rl.question(question, (a) => {
      rl.close();
      res(a.trim().toLowerCase());
    });
  });
  return answer === "y" || answer === "yes";
}

export async function offerSandboxOff(
  dir: string,
  options: SandboxOfferOptions,
  deps: SandboxOfferDeps = {},
): Promise<SandboxOfferOutcome> {
  if (!options.unattended || !options.gateApplies || options.nonInteractive) return "left";
  if (!(deps.isTTY ?? (Boolean(process.stdin.isTTY) && Boolean(process.stdout.isTTY)))) return "left";
  if (deps.inCI ?? runningInCI()) return "left";
  const posture = deps.posture ?? resolveSandboxPosture(dir).posture;
  if (posture.state !== "unavailable") return "left";
  const where = (deps.locate ?? locateSandboxSwitch)(dir);
  // A tracked local file is ignored for this setting; the gate's message says so.
  if (where.tracked) return "left";

  const print = deps.print ?? ((line: string) => console.log(line));
  const file = where.fileExists ? `${where.localFile}` : `${where.localFile} (the file will be created)`;
  print(
    `No OS sandbox is usable here (${posture.reason ?? "no backend"}), and an unattended run does not start without one.\n` +
      `Turning the sandbox off writes ${where.snippet} to ${file}. Git does not track that file.\n` +
      `Agent commands then run with your full user permissions, in this run and later ones on this machine.`,
  );
  const yes = await (deps.prompt ?? askYesNo)("Turn the sandbox off on this machine and continue? [y/N] ");
  if (!yes) return "left";
  try {
    const written = (deps.write ?? writeSandboxMode)(dir, "off");
    print(
      `${written.created ? "Created" : "Updated"} ${written.localFile} with ${where.snippet}. ` +
        `Turn it back on with: ${where.command.replace("sandbox.mode off", "sandbox.mode on")}`,
    );
    return "off";
  } catch (err) {
    print(`The setting was not written: ${err instanceof Error ? err.message : String(err)}`);
    return "left";
  }
}
