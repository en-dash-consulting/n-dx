---
id: "bc675eb2-f9e7-4d9e-9aea-02082980de93"
type: "change"
title: "Make room in the Mac Node header so the Intel standalone ndx starts"
slug: "make-room-in-the-mac-node-header-so"
shortTitle: "Mac Node header fix for Intel ndx"
summary: "The single-file n-dx download for Intel Macs is built but will not start, because the newest Node.js leaves too little free space in its Mac program. This makes that space during the build, and stops the build with a clear message if there is still not enough."
intent: "Change only scripts/build-exe.mjs and tests/unit/build-exe.test.js, plus the PRD record. No workflow, no Node version pin, no dependency change, no changeset (no published package changes).\n\nCause (reproduced under Rosetta; upstream nodejs/node#68460 and nodejs/postject#111, both open): in buildTarget, postject adds one LC_SEGMENT_64 with one section to the Mach-O header, 152 bytes, and codesign then adds LC_CODE_SIGNATURE, 16 bytes, when the image has none. The official Node v24.24.0 darwin-x64 binary has 128 bytes free between the end of its load commands and its first section once `codesign --remove-signature` has run. Short of 152, LIEF moves the sections but not __DATA,__thread_bss, and dyld aborts with \"unsupported thread-local, larger than 4GB\". Between 152 and 168, the program starts and prints, but codesign overwrites the first bytes of the first section and it dies with SIGBUS, while `codesign --verify --strict` still passes. So the number that matters is 168 on an unsigned image, or 152 while LC_CODE_SIGNATURE is still there (a build on a host that is not a Mac).\n\nFix: add an exported pure function beside stripAuthenticode, in the same style, that takes a thin 64-bit little-endian Mach-O Buffer. Free room = lowest non-zero file offset of any section, minus (32 + sizeofcmds). With enough room, return the image unchanged. Without it, remove LC_FUNCTION_STARTS (0x26), LC_DATA_IN_CODE (0x29) and LC_SOURCE_VERSION (0x2a), 48 bytes that only debugging tools read and that ld can leave out; keep every other command byte for byte and in order, zero the freed header bytes, update ncmds and sizeofcmds, and move no file offset. If there is still too little, throw an Error naming the bytes free, the bytes needed, the Node version and nodejs/node#68460. Refuse an image that is not a thin 64-bit Mach-O, or whose load commands run past the end. In buildTarget, call it for darwin targets only, after the signature is removed and before inject, for both the plain and the sealed (app) copy. The throw therefore happens on every host, including the arm64 Mac that builds the Intel copy for the signed Desktop release, before anything is signed or notarized.\n\nTests: build small synthetic Mach-O buffers in the test file, as the Authenticode tests do for PE. No download and no real Node binary in a unit test. Do not weaken, skip or delete any test and raise no timeout.\n\nThe session that captured this builds the full darwin-x64 executable with Node v24.24.0 and runs it under Rosetta after the run, outside the sandbox."
acceptanceCriteria:
  - "A Mac Node binary with enough free header room is passed to the injection unchanged"
  - "A Mac Node binary short of room loses only LC_FUNCTION_STARTS, LC_DATA_IN_CODE and LC_SOURCE_VERSION; every other load command is kept in order, ncmds and sizeofcmds match, and no byte from the first section on changes"
  - "The room required is 168 bytes when the image has no LC_CODE_SIGNATURE and 152 when it has one, and a unit test covers an image with 160 bytes free in each case"
  - "When removing those commands is not enough, the build fails before injection and the message names the bytes free, the bytes needed, the Node version and the upstream issue"
  - "An image that is not a thin 64-bit Mach-O, or whose load commands run past its end, is refused"
  - "The plain and the sealed copy of every darwin target go through the same step; Windows and Linux targets do not"
  - "A darwin-x64 executable built with Node v24.24.0 prints the n-dx version and exits 0"
  - "Only scripts/build-exe.mjs, tests/unit/build-exe.test.js and the PRD record change"
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "high"
tags:
  - "standalone-exe"
  - "macos"
source: "ndx-capture"
---
