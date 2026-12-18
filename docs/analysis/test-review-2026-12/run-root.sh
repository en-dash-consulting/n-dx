#!/bin/sh
# Runs the root unit, integration and e2e suites with subprocess coverage, the
# per-test recorder and argv tracing. Same environment as run-pkgs.sh. Takes
# about 13 minutes.
: "${NDX_AUDIT_OUT:?set NDX_AUDIT_OUT}" "${NDX_AUDIT_DIR:?set NDX_AUDIT_DIR}"
ROOT=$(git rev-parse --show-toplevel) || exit 1
cd "$ROOT" || exit 1
s=$(date +%s)
"$ROOT/node_modules/.bin/vitest" run --config "$NDX_AUDIT_DIR/root-config.mjs" --root "$ROOT" \
  --exclude '**/sourcevision-evals/evals.test.js' > "$NDX_AUDIT_OUT/cov-root.log" 2>&1
echo "root exit=$? secs=$(( $(date +%s) - s ))"
