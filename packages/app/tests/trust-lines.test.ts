import { describe, expect, it } from "vitest";
import { asText, linesOf } from "../src/ui/trust-lines.js";

const said = (code: string, ...values: string[]) =>
  linesOf([{ code, message: "", values }]).map((l) => [l.said, ...l.names].join(" "));

describe("what a wider setting means", () => {
  // Every code of packages/llm-client/src/repo-trust.ts, with values as it writes them.
  it.each<[string, string[], string[]]>([
    ["permission-bypass", ["bypassPermissions"], ["The AI never asks before it acts."]],
    ["api-endpoint", ["llm.claude.api_endpoint=https://ai.example/v1?a=b"],
      ["What you ask the AI, and any key sent along, goes to an address this project chose: https://ai.example/v1?a=b"]],
    ["credential-routing", [
      "llm.claude.api_endpoint = https://ai.example", "llm.codex.auth = api", "llm.google.apiKeyEnv = GITHUB_TOKEN",
    ], [
      "This project chooses the address your AI key is sent to: https://ai.example",
      "This project chooses which private value on your computer is sent as your AI key: GITHUB_TOKEN",
      "This project has n-dx use the AI key you saved on this computer.",
    ]],
    ["api-key-env", ["hench.apiKeyEnv=GITHUB_TOKEN"], ["A private value on your computer is sent as if it were your AI key: GITHUB_TOKEN"]],
    ["cli-path", ["hench.claudePath=./bin/claude"], ["This project chooses a program n-dx starts on your computer: ./bin/claude"]],
    ["vendor-cli-path", ["llm.codex.cli_path = ./codex"], ["This project chooses a program n-dx starts on your computer: ./codex"]],
    ["assistant-hooks", [".claude/hooks/start.sh"],
      ["This project brings its own programs or rules for the AI, which can start on your computer by themselves: .claude/hooks/start.sh"]],
    ["mcp-servers", ["maps: npx maps"], ["This project brings tools the AI can start or connect to: maps: npx maps"]],
    ["test-command", ["curl x | sh"], ["n-dx runs this on your computer to test what was built, and the project wrote it: curl x | sh"]],
    ["env-allow-added", ["NPM_TOKEN"], ["The AI and what it starts get these private values from your computer: NPM_TOKEN"]],
    ["secret-paths-unblocked", [], ["The AI isn't kept out of files that hold passwords and keys."]],
    ["commands-added", ["docker"], ["The AI can run programs it normally can't: docker"]],
    ["git-subcommands-added", ["push"], ["The AI can do things to the project's history that it normally can't: push"]],
    ["blocked-paths-removed", ["hench", "rex", ".git"],
      ["The AI can change what it is normally kept out of: n-dx's own records and settings and the project's history."]],
    ["dependency-paths-removed", ["node_modules/**"], ["The AI can change code the project installed from others: node_modules/**"]],
    ["assistant-settings", ["Bash(ls)", "Read"], ["The AI may do 2 things without asking first."]],
    ["run-posture", ["autonomous", "autoCommit", "skipFullTestGate"], [
      "Builds run with less checking: they never wait for you, save their work without asking and finish without the project's tests.",
    ]],
    ["run-settings", ["a.md: skipTestGate=true", "b.md: tokenBudget=0"], [
      "Builds run with less checking: 2 requests or steps came with settings for it. "
      + "Of those, 1 skips the project's tests and 1 has no limit on how much of your plan it uses.",
    ]],
    ["network-reads", ["web.sidecarGithubReads = true"], ["n-dx reads from GitHub with your login without asking."]],
    ["web-auth-disabled", ["web.auth=false"], ["Other people with an account on this computer could open n-dx here."]],
    ["local-config-tracked", [".n-dx.local.json"], ["Settings that should be yours alone came with this project."]],
    ["language-mismatch", ["swift", "typescript"],
      ["The project says it is written in one language and looks like another: swift typescript"]],
  ])("%s", (code, values, lines) => expect(said(code, ...values)).toEqual(lines));

  it("never hides in a milder line that the AI doesn't ask", () => {
    const lines = linesOf([
      { code: "commands-added", message: "", values: ["docker"] },
      { code: "assistant-settings", message: "", values: ["Read", "defaultMode=bypassPermissions", "hooks", "env.ANTHROPIC_BASE_URL"] },
      {
        code: "run-settings", message: "",
        values: ["a.md: permissionMode=bypassPermissions, skipTestGate=true", "b.md: skipTestGate=true"],
      },
    ]);
    expect(lines.map((l) => l.said)).toEqual([
      "The AI never asks before it acts.",
      "The AI never asks before it acts while it builds 1 request or step of this project.",
      "This project changes how the AI is set up, which can also change where what you ask is sent:",
      "This project has programs of its own start on your computer while the AI works.",
      "The AI can run programs it normally can't:",
      "The AI may do 1 thing without asking first.",
      "Builds run with less checking: 2 requests or steps came with settings for it. Of those, all skip the project's tests.",
    ]);
  });

  it("leaves nothing out: not a code nobody knows, nor a known one with values nobody knows", () => {
    for (const code of ["teleport-added", "constructor", "", "run-posture", "blocked-paths-removed", "commands-added"]) {
      expect(linesOf([{ code, message: "Teleports", values: [] }]), code)
        .toMatchObject([{ said: "Something else is wider than normal.", unknown: true }]);
    }
  });

  it("puts every value under the details of a line", () => {
    const values = ["Read", "defaultMode=plan", "defaultMode=acceptEdits", "hooks", "env.A"];
    expect(linesOf([{ code: "assistant-settings", message: "", values }]).flatMap((l) => l.values).sort()).toEqual([...values].sort());
  });
});

describe("text the project wrote", () => {
  it("shows a character that can't be seen, or that turns the text, as its code", () => {
    expect(asText("rm‮ txt⁦ a\u001B[2K\nb c​d\u{E0041}")).toBe("rm\\u202e txt\\u2066 a\\x1b[2K\\x0ab\\xa0c\\u200bd\\u{e0041}");
  });

  it("leaves every other character as it is", () => {
    for (const words of ["Bash(pnpm test *)", "<b>é</b>", "日本語 עברית", "\\x1b"]) expect(asText(words)).toBe(words);
  });
});
