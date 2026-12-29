---
id: "7b951575-75f3-4b67-824c-764504f07ac0"
type: "task"
title: "The Mac update menu shows Install Updates only for builds that install through Squirrel"
slug: "the-mac-update-menu-shows-install"
shortTitle: "Gate Mac Install Updates menu"
summary: "On an unsigned preview Mac the menu no longer offers automatic installation, which that build cannot do; release-signed builds and local test feeds keep the choice."
description: "Review of #1222 (ryrykeith), comment 4957561873. packages/desktop/src/main/desktop.ts #updateMenuItems (about lines 1061-1068) adds the Install Updates submenu (Automatically When Agents Are Quiet / Ask Me First) on every darwin build when updater.available. The resolved UpdateSource carries install: 'squirrel' | 'browser' (installMethod in packages/desktop/src/shared/update-model.ts ~line 60: squirrel only for release-signed or local test feed builds). An unsigned preview resolves 'browser': it opens https://docs.n-dx.dev/desktop/ and the user replaces the app by hand, so the auto/ask choice does nothing, but the menu shows it, enabled, with auto selected.\\n\\nFix: expose from Updater whether the resolved source installs through Squirrel (for example a getter reading this.#opts.source: kind 'feed' and install 'squirrel'), and add the Install Updates submenu only when it does. Keep 'Check for Updates Automatically' for every build with a feed, the preview included. Do not change the install mode setting itself, the browser path, or Windows. Prefer moving the menu decision into a pure, Electron-free function (in src/shared/ or next to the updater) so a unit test can cover it, since desktop.ts imports Electron.\\n\\nTests: cover the menu items for three sources: an unsigned Mac build (install browser: no Install Updates submenu, Check for Updates Automatically present), a release-signed Mac build (squirrel: submenu present) and a local test feed on an unsigned build (squirrel: submenu present). Show the test fails before the fix. Check packages/desktop/README.md 'Updates' (the Install Updates bullet) and say there that an unsigned preview has no Install Updates choice. No changeset: the existing desktop changeset covers this unreleased behaviour."
acceptanceCriteria:
  - "An unsigned Mac build (install: browser) shows no Install Updates submenu; Check for Updates Automatically is still shown"
  - "A release-signed Mac build and a local test feed (install: squirrel) still show Install Updates with Automatically When Agents Are Quiet and Ask Me First"
  - "A unit test covers the three cases and fails without the fix; pnpm --filter @n-dx/desktop typecheck and test pass"
  - "packages/desktop/README.md says an unsigned preview has no Install Updates choice"
priority: "high"
source: "#1222 review"
---
