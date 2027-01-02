// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * A copy of an unsaved file with Windows line ends is known whatever git does
 * to the line ends of either name. Whole `--keep-unsaved` runs in a real
 * repository.
 */

const DRAFT = "the person's notes\r\nin two lines\r\n";

let p: KeepUnsavedProject;

beforeEach(async () => { p = await setupKeepUnsavedProject("hench-keep-line-ends-"); });
afterEach(async () => { await p.dispose(); });

const attributes = (text: string): void => {
  p.put(".gitattributes", text);
  p.git("add", ".gitattributes");
  p.git("commit", "-qm", "attributes");
};

describe.each([
  ["a small one", DRAFT],
  ["a large one", DRAFT.repeat(40_000)],
])("a copy of %s", (_size, draft) => {
  const SETTINGS = ["false", "true", "input"];
  const ATTRIBUTES = [
    "", "* text=auto\n", "notes.txt text\n", "copy.txt text\n", "notes.txt -text\n", "copy.txt -text\n", "copy.txt text eol=crlf\n",
  ];
  const cases = SETTINGS.flatMap((autocrlf) => ATTRIBUTES.map((text) => ({ autocrlf, text })));

  it.each(draft === DRAFT ? cases : cases.slice(0, 4))("stops the build before its commit (autocrlf $autocrlf, attributes '$text')", async ({ autocrlf, text }) => {
    if (text) attributes(text);
    p.git("config", "core.autocrlf", autocrlf);
    p.put("notes.txt", draft);
    const from = p.head();
    p.cli.script(p.agent(() => p.put("copy.txt", draft)));

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, p.head()]).toEqual(["failed", from]);
    expect(run.error).toContain("  copy.txt (it holds the same as notes.txt)");
    expect(run.error).toContain("Save the originals in git first: notes.txt.");
    expect(run.unsavedRefusal).toEqual({ code: "unsaved-draft-copied", files: [{ path: "copy.txt", copyOf: "notes.txt" }] });
  });
});

it("one a hook adds and deletes again is taken out while the draft holds it, also when git changes only one of them", async () => {
  attributes("* text=auto\ncopy.txt -text\n");
  p.put("notes.txt", DRAFT);
  const from = p.head();
  p.hook("pre-commit", "git diff --cached --quiet -- app.txt && exit 0", "cp notes.txt copy.txt", "git add copy.txt", "rm copy.txt");
  p.cli.script(p.agent());

  const run = await p.run({ keepUnsaved: true });

  expect([run.status, run.error]).toEqual(["completed", undefined]);
  expect(p.committedSince(from)).toEqual(["app.txt", "new.txt"]);
  expect(p.output()).toContain("took copy.txt (it holds the same as notes.txt) out of it");
});

it.each([true, false])("what git had before with plain line ends is no draft (in the last commit: %s)", async (isLast) => {
  p.git("config", "core.autocrlf", "true");
  p.put("old.txt", "an older text\nin two lines\n");
  p.git("add", "old.txt");
  p.git("commit", "-qm", "old");
  if (!isLast) {
    p.put("old.txt", "a newer text\n");
    p.git("commit", "-qam", "newer");
  }
  p.put("again.txt", "an older text\r\nin two lines\r\n");
  p.cli.script(p.agent(() => p.put("copy.txt", "an older text\r\nin two lines\r\n")));

  const run = await p.run({ keepUnsaved: true });

  expect([run.status, run.error]).toEqual(["completed", undefined]);
});

vi.setConfig({ testTimeout: 60_000 });
