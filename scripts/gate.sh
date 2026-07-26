#!/usr/bin/env bash

script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)" || {
  printf '%s\n' "QA gate configuration error: cannot locate evaluator directory" >&2
  exit 3
}
evaluator="$script_dir/gate.mjs"

if ! command -v node >/dev/null 2>&1; then
  printf '%s\n' "QA gate configuration error: Node runtime is required" >&2
  exit 3
fi
if [ ! -f "$evaluator" ] || [ -L "$evaluator" ] || [ ! -r "$evaluator" ]; then
  printf '%s\n' "QA gate configuration error: sibling gate.mjs evaluator is missing or invalid" >&2
  exit 3
fi

exec node "$evaluator" "$@"
