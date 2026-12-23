---
id: "97886758-d52a-4ef2-bab0-51b8e1344ad6"
type: "task"
title: "The download page offers the unsigned Apple silicon preview, labelled and with steps to open it"
slug: "the-download-page-offers-the-unsigned"
summary: "Adds a page on docs.n-dx.dev that offers the preview for Apple silicon Macs, says plainly that it is unsigned and a preview, and walks people through opening it and checking the download."
description: "New docs page docs/desktop/index.md (VitePress) at https://docs.n-dx.dev/desktop/, linked from the docs nav or guide. Top: a warning box, 'Preview. Unsigned: not signed or notarized by Apple, so macOS warns before opening it.' One download button for Apple silicon pointing at the desktop-v<version> release's -arm64-unsigned.dmg; an Intel entry saying it comes with the signed release; how to tell which Mac you have (Apple menu > About This Mac: Chip Apple vs Processor Intel). Steps to open: drag to Applications first (the sealed app starts its hub only from there); open once and close the warning; System Settings > Privacy & Security > Open Anyway (admin password; Control-click Open no longer works on macOS 15 and later); alternative for developers: xattr -dr com.apple.quarantine \"/Applications/n-dx Desktop.app\". Verify: SHA256SUMS.txt and gh attestation verify <file> --repo en-dash-consulting/n-dx --signer-workflow en-dash-consulting/n-dx/.github/workflows/desktop-preview.yml --source-ref refs/heads/main --deny-self-hosted-runners (all four flags: --repo alone accepts an attestation from any workflow on any branch). Updates: the preview does not update itself; when a newer signed release is in the update feed it opens this page, but the feed lists signed releases only, so for a newer preview people check this page (Check for Updates says so); the signed release will update itself. Limits: extensions and a custom graview.bin need an installed ndx; what was not tested. No Apple developer account details. No Windows download. Keep the version in one place on the page. Add a patch changeset for @n-dx/desktop (read .claude/skills/ndx-release-notes/SKILL.md first) bumping it to the preview version. This page must not be merged to main before the user says so: merging publishes it."
acceptanceCriteria:
  - "docs/desktop/index.md exists with the unsigned-preview warning, an Apple silicon download, an Intel 'comes with the signed release' entry and the which-Mac check"
  - "It gives the Applications, Open Anyway and xattr steps, the checksum and gh attestation verify checks, and the update behaviour"
  - "The docs site builds (pnpm docs build or the docs workflow's build command) and its link check passes"
  - "A patch changeset names @n-dx/desktop"
priority: "medium"
---
