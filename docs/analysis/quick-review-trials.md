# Quick Review Trials

**Dates:** 2026-12-29 to 2026-12-31

[Quick review](../guide/configuration.md#quick-review-experimental) is an optional step in `ndx work`: several fresh reviewers read a task's diff at the same time, one fresh session fixes what they find, and one last reviewer checks the fix. This page holds the measurements behind it.

## The short answer

- **It removes real bugs, but not most of them.** In the trials, three quick reviews and one fix removed 21 of 45 known bugs, for $1.16 a pull request.
- **The finished step missed its bar.** Replayed on the same six pull requests, it removed 18 of the 53 known bugs. The bar, set before it was built, was at least 20. It broke no existing test, and its average cost of $1.60 was right at the limit.
- **The pilot has started.** The owner accepted this result on 2026-12-31, and the pilot runs in the n-dx repository: quick review is on there for every `ndx work` run on the CLI provider. It ends after four weeks or 20 runs with the step, whichever is later. Then the team decides whether to make it the default, keep it opt-in or remove it. Everywhere else quick review stays experimental and off by default.
- **It is a first pass.** It does not replace an adversarial review.

These are measurements from one repository and one model, not a promise of what a run will cost or find.

## The trials

2026-12-29 and 2026-12-30. The question: can several cheap, fresh reviews of a diff, followed by one fix, remove real bugs before a task is committed?

### Method

- Six past n-dx pull requests: #1102, #1166, #1170, #1171, #1209 and #1223, each at a commit where a review had already recorded bugs. Everything ran on throwaway copies.
- One model for every session, Claude Opus 5.5: 228 sessions, $76.98 in all.
- How the approaches would be compared was written down before any fix ran.
- Small tests decide whether a bug is gone. 41 of the first 45 bugs have one, and each had to fail on the original code before it counted. The other 4 were settled by reading.
- In the adversarial trial the reviewers were not told which version of the code they had, and findings were graded with the version hidden.

There are two totals: 45 known bugs in the first comparisons, and 53 after later reviews named more. About half of the 45 were found by these trials themselves, which favours quick reviews. The columns for bugs recorded by earlier reviews, or from our own review rounds, are the fairer test.

### Ways to review and fix

Known bugs gone, of 45:

| Approach | Gone, of 45 | Of the 22 recorded by earlier reviews | Cost per PR | Minutes | Existing tests broken |
|---|--:|--:|--:|--:|--:|
| One review, fix must-fix findings only (the pair-review rule, simulated with one model) | 3 | 1 | $0.32 | 1.3 | 0 of 2,161 |
| Review, fix, repeat three times | 20 | 11 | $1.53 | 5.2 | 10 of 8,596 |
| Three reviews, one fix | 21 | 10 | $1.16 | 2.6 | 1 of 8,613 |
| The same, then a full-file review and a second fix | 23 | 10 | $2.22 | 4.3 | 2 of 8,634 |

The difference between 20, 21 and 23 is too small to rank those three. Only 3 of the 45 findings from diff-only reviews were marked must-fix.

### With an adversarial review

Known bugs gone, of 53, with n-dx's adversarial review:

| Reviews and fixes | Gone, of 53 | Of the 31 from our own rounds | Cost per PR | Minutes |
|---|--:|--:|--:|--:|
| One adversarial round | 13 | 10 | $0.80 | 3.0 |
| Two adversarial rounds | 15 | 10 | $1.52 | 5.4 |
| Quick step only | 22 | 13 | $1.16 | 2.6 |
| Quick step, then one adversarial round | 27 | 18 | $1.86 | 5.3 |

Our own review rounds on these pull requests had caught and fixed 38 bugs. Three quick reviews found and fixed 15 of them. So quick review is a first pass, not a replacement.

### How many reviewers

| Quick reviews | Bugs found, of 45 (average) | Gone after the fix | Cost with the fix |
|---|--:|--:|--:|
| 1 | 11.8 | not run | not run |
| 2 | 17.0 | not run | not run |
| 3 | 20.2 | 21 | $1.16 |
| 4 | 22.4 | 21 | $1.24 |
| 5 | 24.0 | 22 | $1.37 |

That is why three is the default and five the limit.

### Why the fix is checked

Fixes cause bugs. Of the 18 real problems the second adversarial rounds found, 6 came from an earlier fix. That is why the built step checks its fix.

## The first four real tasks

On 2026-12-31 quick review ran on four dashboard tasks in this repository. Each had 2 to 6 different problems reported (5 to 13 findings), all fixed, for 142 seconds and $1.73 more per task on average.

In two of the four the check could not run, because the account had reached its usage limit. A fresh reader then found five new mistakes in those two fixes.

## The replay of the built step

The trials ran from scripts and never ran the check, the repair or the undo. So on 2026-12-31 the finished step ran once on the same six pull requests, with the same model, through hench's real work loop.

What differed from the trials:

- Reviewers saw the whole pull request except the PRD, so its docs and changesets too. The trials showed them source code only.
- The fix was type-checked, then checked by a last reviewer, with one repair and an undo if that failed.
- The full test gate was off. The tests related to the fix's files ran afterwards, before and after the fix.

### Against the bar

The bar was set in the plan before the build:

| Measure | Bar | Result | Met? |
|---|---|---|---|
| Known bugs gone, of 53 | at least 20 | 18 | **No** |
| Existing tests newly failing | none | 0 of 8,637 (3 failed before the fix as well) | Yes |
| Average cost per pull request | at most $1.60 | $1.60 from the sessions' own token counts ($1.51 on hench's run records) | Right at the limit |

### What a shorter cache would have cost

In the replay, Claude Code kept the prompt cache for an hour, which costs twice the input price to write. The reviewers and the check make one call each and read almost nothing back.

hench now turns the cache off for those calls and uses the five-minute cache for the fix session. At list prices, the replay's 32 recorded calls would then have cost $1.15 a pull request on average instead of $1.60.

- **This is not a new measurement.** It is the replay's calls priced again, not a new replay. The reviewers read the same text, so what they find should not change, but that was not measured.
- **On a Claude subscription** there is no bill per call. Claude Code's docs, as read on 2026-12-31, do not say how the two cache lengths count towards plan limits.
- **With an API key** the five-minute cache was already the default, so the saving there is smaller.

### Per pull request

"Different problems" counts a repeated finding once. "Trial" is what the scripts removed with three reviews and one fix.

| PR | Findings | Different problems | Fixed | Known bugs gone | Trial | Check of the fix | Seconds | Cost |
|---|--:|--:|--:|--:|--:|---|--:|--:|
| #1102 | 8 | 5 | 4 | 3 of 9 | 4 | passed | 125 | $1.19 |
| #1166 | 6 | 6 | 5 | 5 of 11 | 4 | passed, 2 should-fix findings left for later | 242 | $2.37 |
| #1170 | 6 | 3 | 2 | 2 of 8 | 2 | passed | 86 | $0.72 |
| #1171 | 7 | 4 | 2 | 0 of 6 | 1 | passed, 1 should-fix finding left for later | 172 | $1.62 |
| #1209 | 9 | 5 | 4 | 6 of 11 | 6 | 2 must-fix findings, repaired, then passed | 329 | $2.54 |
| #1223 | 4 | 2 | 2 | 2 of 8 | 5 | passed | 99 | $1.17 |
| Total or average | 40 | 25 | 19 | 18 of 53 | 22 | | 175 | $1.60 |

### What worked

- All but one of the known bugs the reviewers named were removed. The fix session skipped the other one and gave its reason. So the shortfall is mostly in what the reviewers found, not in the fix.
- The check found mistakes in three of the six fixes. Two were must-fix; the one repair removed both, and the second check passed.
- The fix session named repeated findings itself.
- No fix was undone, and every check ran. The undo was tried separately on a copy with a deliberately broken fix, and it left the tree exactly as it was.

### Why it missed the bar

- **Partly chance.** Reviewers differ from run to run, and each pull request ran once.
- **Docs can hide a bug.** In one pull request, four of the trial's five reviewers found the same bug. In the replay none of three did. They had also seen the change's own changeset, which says the code does the right thing in that case. Three more reviewers got the same change without its Markdown files, and two of them found the bug. This was one bug and one pull request, so it is a lead, not a proven cause. The extra try cost $0.86 and does not count in the replay's result.

## Limits

- Six pull requests from one repository, one model, one run each.
- Claude did the grading. The 47 bugs with a test were settled by the test. A separate reader who did not know the bar settled the other 6 by reading, and found all 6 still there.
- New mistakes a fix may have brought in were looked for only by the check and the related tests.
- Codex as the vendor, and Windows, were not tried.
- The n-dx repository sets no `rex.test` command. So in the pilot only the full test gate tests a quick fix, and with `--skip-test-gate` only the last reviewer checks it. If that check cannot run either (a cost limit, the token budget, a failed call), the fix is still committed, with neither a test nor a finished check. The run summary then says "The fix was not checked", and the run record has the reason in `quickReview.fix.checks[].notRun`. Read that fix's commit yourself before you rely on it.
