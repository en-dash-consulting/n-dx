---
id: "ab801c27-4b75-4aff-95cf-865752475ba1"
type: "task"
title: "Start CLIs under test with an allow-listed environment"
slug: "start-clis-under-test-with-an-allow"
description: "Thread: https://github.com/en-dash-consulting/n-dx/pull/1207#discussion_r5024435214. hermeticEnv drops a named list of credentials, endpoints and CLI paths (99924f6c6). Still passed through: npm_config_registry, the proxy variables, SSH_AUTH_SOCK, GIT_AUTHOR_*, GIT_SSH_COMMAND, NODE_PATH and an ambient NODE_OPTIONS. Separately, packages/core/claude-integration.js probes /usr/local/bin/claude and /opt/homebrew/bin/claude by absolute path, so a harnessed ndx init can find a real claude.\n\nPass only listed variables, plus what the test sets. Windows needs its own system variables on the list."
acceptanceCriteria:
  - "A variable that is neither on the list nor set by the test does not reach the CLI under test"
  - "A harnessed ndx init finds no claude outside the harness PATH"
  - "The hostile profile sets the variables named above and passes"
  - "Every suite passes on Linux, macOS and Windows"
priority: "low"
source: "review of #1207"
---
