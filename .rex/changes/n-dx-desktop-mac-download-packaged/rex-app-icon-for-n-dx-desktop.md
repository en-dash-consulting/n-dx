---
id: "5d95b2dc-9c19-407e-a6e4-643fcf9019bd"
type: "task"
title: "Rex app icon for n-dx Desktop"
slug: "rex-app-icon-for-n-dx-desktop"
summary: "Gives the desktop app its own icon, the n-dx Rex dinosaur, so people can recognize it in the Dock and in Applications."
description: "Redraw the existing Rex (`packages/rex/Rex-F.png`, 300 px) as a sharp macOS app icon. Same character, pose and colors; do not restyle it.\n\nPixel grid measured from the original (P purple #6c41f0, G teal #00e5b9, `.` background), 16 columns by 15 rows:\n```\n.......PPPPP....\n.....PPPPPPPPPPP\n.....PPP.PPPPPPP\n....PPPPPPPPPPPP\n....PPPGPGPPPPPP\n....PPGGGGGGGGG.\n.....PPGGGGGGG..\n.....PPPGPPGPPP.\n....PPPPGGGPPPP.\nPPPPPPPPPGGGPP..\nPPPPPPPPPGGGP...\nPPPPPPPGGGGGP...\n.PPPPPPPGGGPP...\n..PPPPPGGGPPP...\n....PPPG.PPGGG..\n```\nBelow Rex: a teal ground line one cell high, no gap. Background navy #001769.\n\n- `packages/desktop/scripts/make-icon.mjs`: plain Node, no dependency and no child process. It holds the grid and writes `packages/desktop/build/icon.png` (1024 x 1024, RGBA) and `packages/desktop/build/icon.svg`. Running it again gives identical files. Commit script and output.\n- macOS shape: rounded square 824 px wide centered on a transparent 1024 canvas, corner radius about 185, smooth edges on the corners. Rex is centered by eye inside it, whole-number cell size, crisp pixel edges. The ground line runs to both edges of the rounded square and is clipped by it.\n- Readable at 32 and 16 px: check by downsampling, and make the cell size as large as the margins allow.\n- The running app uses it: in a source checkout on macOS, `app.dock?.setIcon(...)` with the PNG. Skip quietly when the file is missing. `scripts/copy-assets.mjs` may copy the PNG to `dist/`.\n- Unit test: the PNG is 1024 x 1024 with transparent corners, sample points inside Rex, the belly, the ground line and the background have the expected colors, and the committed files match what the script generates.\n\nRuns use --skip-test-gate because the agent sandbox cannot run git in this worktree; run the desktop typecheck, build and tests yourself. You cannot open a window; the operator checks the look."
acceptanceCriteria:
  - "build/icon.png is a 1024 x 1024 macOS-shaped icon showing the same Rex, in the brand colors, with crisp pixel edges"
  - "The script regenerates identical files with no new dependency"
  - "The Dock shows Rex when the app runs from source on a Mac"
  - "Unit tests cover size, transparency, colors and drift between script and output"
priority: "high"
tags:
  - "desktop"
  - "design"
---
