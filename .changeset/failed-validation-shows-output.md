---
"@n-dx/hench": patch
---

When a task's own tests fail, `ndx work` now shows what the test command printed and how it ended, and names a timeout as a timeout.

The reason starts with one line that gives the exit code, time limit, output limit or signal, and then the command. The command is shortened to the plain words that open it, such as `npm test …`, so flags, quoted text and variable assignments, which can hold credentials, are not saved. The end of stdout and of stderr follows, each labelled, cut to 4,000 characters, without terminal colour codes and with credentials masked. Before, failures printed to stdout were lost, and any text on stderr hid a timeout.

Some printed lines are not saved whole, because they can hold a credential:

- A line where a colour or other terminal code may hide a credential is replaced by `[line left out: it may hold a credential]`.
- A command line that the test runner repeats, such as npm's `> node test.js …`, is shortened like the command itself, and cut at the first value that the shortened command leaves out.
- Any other line is cut at a long flag that the shortened command leaves out, at a short flag such as `-p` when a value follows it, and at a left-out value that looks like a credential: 8 or more characters with a letter and a digit, and no space, `/` or `.`.
- A private key is masked even when its first or last line is missing, also when each line has a prefix such as `E   + ` or a line number.
- When output has too many terminal codes to check, its earlier part is left out and the stream is marked as cut.

A failing test is also no longer reported as a vendor sign-in, rate-limit, oversized-brief or uncommitted-work problem because of words in its output or command.
