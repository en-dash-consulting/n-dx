#!/bin/sh
# Runs every package suite with the per-test recorder. From the repository
# root, after `pnpm install --frozen-lockfile && pnpm build`:
#   NDX_AUDIT_OUT=/abs/out NDX_AUDIT_DIR=/abs/repo/node_modules/.cache/ndx-audit sh run-pkgs.sh
# Takes about 25 minutes. Coverage thresholds are zeroed so a floor does not
# stop the run.
: "${NDX_AUDIT_OUT:?set NDX_AUDIT_OUT}" "${NDX_AUDIT_DIR:?set NDX_AUDIT_DIR}"
ROOT=$(git rev-parse --show-toplevel) || exit 1
for p in lang-go lang-java lang-kit lang-php lang-python lang-runtime lang-sql lang-terraform graview graview-face llm-client sourcevision rex hench web; do
  cd "$ROOT/packages/$p" || exit 1
  s=$(date +%s)
  "$ROOT/node_modules/.bin/vitest" run --coverage --coverage.provider=custom \
    --coverage.customProviderModule="$NDX_AUDIT_DIR/per-test-provider.mjs" \
    --coverage.reportsDirectory="$NDX_AUDIT_OUT/cov/$p" \
    --coverage.reporter=json --coverage.reporter=json-summary \
    --coverage.thresholds.lines=0 --coverage.thresholds.statements=0 \
    --coverage.thresholds.branches=0 --coverage.thresholds.functions=0 \
    > "$NDX_AUDIT_OUT/cov-$p.log" 2>&1
  echo "$p exit=$? secs=$(( $(date +%s) - s )) $(grep -E '^ +(Test Files|Tests) ' "$NDX_AUDIT_OUT/cov-$p.log" | tr -s ' ' | tr '\n' ';')"
done
