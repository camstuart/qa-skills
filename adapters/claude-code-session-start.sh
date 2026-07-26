#!/bin/bash
# Records a per-session gate fingerprint baseline. Never blocks session start:
# every failure path exits 0 and the Stop hook fails open to a full gate run.

input=$(cat) || exit 0
[ -n "${CLAUDE_PROJECT_DIR:-}" ] || exit 0
[ -f "$CLAUDE_PROJECT_DIR/qa/gate.sh" ] || exit 0
command -v node >/dev/null 2>&1 || exit 0

session_id=$(
  printf '%s' "$input" | node -e '
    const fs = require("node:fs");
    try {
      const value = JSON.parse(fs.readFileSync(0, "utf8"));
      const id = value.session_id;
      if (typeof id === "string" && /^[A-Za-z0-9._-]+$/.test(id)) {
        process.stdout.write(id);
      }
    } catch {}
  '
)
[ -n "$session_id" ] || exit 0

cd "$CLAUDE_PROJECT_DIR" || exit 0
fingerprint=$(bash qa/gate.sh fingerprint . 2>/dev/null) || exit 0
printf '%s' "$fingerprint" > "${TMPDIR:-/tmp}/qa-gate-baseline-$session_id"
exit 0
