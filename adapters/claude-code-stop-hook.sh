#!/bin/bash

input=$(cat) || {
  echo "QA hook configuration error: could not read Stop hook input." >&2
  exit 3
}

if ! command -v node >/dev/null 2>&1; then
  echo "QA hook configuration error: Node.js is required to parse Stop hook input." >&2
  exit 3
fi

active=$(
  printf '%s' "$input" | node -e '
    const fs = require("node:fs");
    try {
      const value = JSON.parse(fs.readFileSync(0, "utf8"));
      if (typeof value.stop_hook_active !== "boolean") {
        throw new Error("stop_hook_active must be a boolean");
      }
      process.stdout.write(value.stop_hook_active ? "true" : "false");
    } catch (error) {
      console.error(`QA hook configuration error: invalid Stop hook JSON: ${error.message}`);
      process.exit(3);
    }
  '
)
parse_status=$?
if [ "$parse_status" -ne 0 ]; then
  exit "$parse_status"
fi

if [ "$active" = "true" ]; then
  exit 0
fi

if [ -z "${CLAUDE_PROJECT_DIR:-}" ]; then
  echo "QA hook configuration error: CLAUDE_PROJECT_DIR is not set." >&2
  exit 3
fi

if [ ! -f "$CLAUDE_PROJECT_DIR/qa/gate.sh" ]; then
  exit 0
fi

if ! cd "$CLAUDE_PROJECT_DIR"; then
  echo "QA hook configuration error: cannot enter CLAUDE_PROJECT_DIR." >&2
  exit 3
fi

# Hooks enforce only the code phase; plan gating is manual/CI (see README).
exec bash qa/gate.sh code
