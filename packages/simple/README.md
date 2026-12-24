# @n-dx/simple

A plain-language front end for n-dx. It covers the product loop only: add an idea, rank it, say what done means, build it, review it. It sits beside the existing dashboard and changes none of it.

## Run it

```sh
node packages/simple/bin/cli.js /path/to/project   # from a checkout
ndx simple                                          # once installed and approved as an extension
```

It prints a private link. Open that link. The server listens on `127.0.0.1` only, checks the `Host` header, and needs a per-run token on every API call.

## The journey

1. **Add.** One question per screen: the idea, who it is for, why it matters, how you will know it is done. A draft follows for edits and a priority. "Polish with AI" is optional and fails quietly.
2. **Prioritize.** Four importance levels, a "Top pick" star, and tick up to five items for this round.
3. **Clarify.** One item at a time. Each "Done when" line is checked for words that cannot be verified ("fast", "works well").
4. **Build.** Items need at least one "Done when". Runs one after another with `ndx work --task=<id> --yes`. Stop button. Nothing is pushed or merged.
5. **Review.** Accept, or request changes. A requested change becomes a new "Done when" and the item returns to the list. "What shipped" exports as Markdown.

A bar at the top shows what is building or waiting for review on every screen.

## Words

| Page says | n-dx calls it |
| --- | --- |
| Idea | change |
| Done when | acceptance criteria |
| Build | hench run via `ndx work` |
| Must / Should / Could / Later | critical / high / medium / low |

Placement, the Inbox, areas and capabilities are hidden. A change builds without being placed.

## How it works

The server spawns `ndx` and never imports n-dx code (the extension contract). Reads use `ndx status --format=json`. Writes use `ndx rex add|update` and run one at a time. The page keeps two things n-dx does not: this round's picks and review decisions, in `.ndx/simple/state.json`.

## Test

```sh
pnpm --filter @n-dx/simple test
```

Covers the vague-line checker, stage mapping, auth and host checks, input validation, add/edit/undo, build order, failed builds, the five-item cap, and review.

## Not in v1

- AI-written follow-up questions or criteria. The n-dx CLI has no call for them.
- Pushing, opening a PR, or merging.
- Hosting, multiple users, editing structure.
- Registering as a hub sidecar. The manifest declares the `simple` command only.
