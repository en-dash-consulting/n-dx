---
id: "50b94715-80fc-4101-8d09-3aa049f6dfe4"
type: "change"
title: "An unsigned Mac build offers only the update choices it can keep"
slug: "an-unsigned-mac-build-offers-only-the"
shortTitle: "Unsigned Mac update menu"
summary: "The update menu on an unsigned preview Mac stops offering automatic installation, which that build cannot do, and keeps the choice to check for updates automatically."
intent: "Review of #1222, comment 4957561873 (update-model.ts:60, desktop.ts #updateMenuItems). The Mac app menu shows Install Updates > Automatically When Agents Are Quiet / Ask Me First on every Mac where updater.available is true. An unsigned (ad-hoc) preview build resolves install: browser: it opens the download page and the user replaces the app by hand, so automatic installation never happens, yet the radio stays selected by default and suggests it does."
acceptanceCriteria:
  - "The Install Updates submenu is shown only when the resolved update source installs through Squirrel"
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "high"
source: "#1222 review"
---
