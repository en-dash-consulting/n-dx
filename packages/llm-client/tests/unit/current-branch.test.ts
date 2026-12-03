import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("node:child_process", () => ({ execFileSync: vi.fn(), execFile: vi.fn(), spawn: vi.fn() }));
import { execFileSync } from "node:child_process";
import { getCurrentBranch } from "../../src/exec.js";

beforeEach(() => vi.mocked(execFileSync).mockReset());

describe("getCurrentBranch", () => {
  it("hides the git console while returning the trimmed branch", () => {
    vi.mocked(execFileSync).mockReturnValue("feature/review\n");
    expect(getCurrentBranch("/project")).toBe("feature/review");
    // On Windows the helper runs git by its PATH-resolved full path, never a bare
    // name a project-root git.exe could shadow.
    expect(execFileSync).toHaveBeenCalledWith(expect.stringMatching(/(^|[\\/])git(\.exe)?$/i), ["rev-parse", "--abbrev-ref", "HEAD"], expect.objectContaining({ cwd: "/project", windowsHide: true }));
  });
  it("still returns undefined outside a repository", () => {
    vi.mocked(execFileSync).mockImplementationOnce(() => { throw new Error("not a repository"); });
    expect(getCurrentBranch("/project")).toBeUndefined();
  });
});
