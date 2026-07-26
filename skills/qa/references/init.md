# Init mode

Goal: install a portable, project-specific QA setup with proven concern
commands. Package installation is inert; initialization activates project QA
checks by creating `qa/gate.sh`. State that before the user approves the setup.

## Discover and propose

1. Resolve the target project root and inspect its manifests, lockfiles,
   languages, monorepo/workspace layout, source and test roots, shared
   components/tokens/helpers, lint/test scripts, architecture configuration,
   default branch, and plan/spec locations. Identify generated/vendor paths and
   checks already enforced reliably. For monorepos, identify paradigm roots
   (for example `workers/`, `apps/web/`, `apps/mobile/`, shared UI packages).
2. Draft `qa/profiles.json` from observed paradigm roots. Start from
   `../../templates/profiles.json`, keep only profiles that match this repo,
   and adjust path globs to real trees. A single-package repo may use
   `"profiles": {}` so every concern is `applies: [always]`. Ask the user to
   approve profile names and paths before writing concerns.
3. Read `catalogue.md`. Propose only concerns supported by observed project
   structure and explain the evidence for each. Tag each proposal with
   `applies: [always]` or the relevant profile names. Omit irrelevant languages
   and redundant checks. Ask the user to approve or adjust the starter set
   before writing concerns.
4. For each approved concern, choose a template tier: use
   `../../templates/concern-minimal.md` when the concern is code-only, single
   language, and grep-or-one-binary; use
   `../../templates/concern-example.md` when plan phase, multiple languages, or
   multi-tool detection is needed. Prefer a small proven starter set over a
   large unproven one. Find a real conforming example, real scope/exclude
   globs, `applies` tags, applicable exceptions, and the smallest useful
   inventory/detection procedure. Persist beside every command the outcome
   fields required by that template. A fallback command requires its own
   complete outcome block.

## Check tools without downloads

Never probe with a package-runner form that may fetch a missing package. Use
exact non-installing checks:

```bash
command -v gitleaks >/dev/null 2>&1 && gitleaks version
test -x ./node_modules/.bin/knip && ./node_modules/.bin/knip --version
test -x ./node_modules/.bin/jscpd && ./node_modules/.bin/jscpd --version
```

Apply the first form to PATH-installed tools and the second to JavaScript
project dependencies. For a workspace package, resolve and execute its existing
`node_modules/.bin/<tool>` path directly. A package script is safe only after
inspection proves it does not call a downloading runner. Offer a missing tool
as a development dependency and wait for approval before installation. If
declined, use a documented fallback and record reduced confidence.

## Install

1. Create `qa/concerns/`, `qa/reports/code/`, and `qa/reports/plan/`.
2. Copy both package files `scripts/gate.sh` and `scripts/gate.mjs` into the
   target as sibling files `qa/gate.sh` and `qa/gate.mjs`. Preserve their
   contents and run `chmod +x qa/gate.sh`; do not make `gate.mjs` executable.
3. Write the approved `qa/profiles.json`.
4. Generate each approved concern from its chosen template (minimal or full),
   retaining only present languages and replacing every placeholder with
   project evidence, including `applies` and every command's persisted outcome
   contract.
5. Keep package adapters unchanged. Creating `qa/gate.sh` activates the bundled
   Claude Stop hook and Pi reminders for this project; both enforce only the
   `code` phase. List the manual gate commands (`./qa/gate.sh code`, `plan`,
   and `all`) in the handoff, noting `plan` and `all` are manual/CI checks.
   When any installed concern declares the plan phase, add one handoff line:
   plan concerns are checked only when the user runs `qa-review-plan <spec>`
   before implementing, or `./qa/gate.sh plan` manually — no hook enforces
   them.

## Prove and hand off

Run every generated inventory, detection, and fallback command against its
final scope under its persisted timeout. Prove its executable/version check and
each practically reproducible documented exit class; compare observed output
and status to the persisted success/no-findings/findings/execution-error
semantics. Record a bounded sample. Fix invalid arguments, incomplete outcome
contracts, malformed/noisy output, or unreasonable runtime. Unavailable tools
use only the persisted fallback condition; execution errors block completion.

Finally smoke-test the identity commands:

```text
./qa/gate.sh fingerprint .
./qa/gate.sh plan-fingerprint <normalized-plan-file>
./qa/gate.sh concern-fingerprint '<sorted-concern-slugs-json>'
```

The root fingerprint models project identity for both phases. Each command must
exit 0 and emit exactly `sha256:` plus 64 lowercase
hexadecimal characters. If the project has no plan/spec yet, use another
existing, normalized project file solely to smoke-test `plan-fingerprint` and
report that substitution. Then run `./qa/gate.sh code` and
`./qa/gate.sh plan`. A fresh setup normally returns actionable exit 2 for each
phase that has concerns, because no completed run exists; a phase no concern
declares exits 0. That proves both installed gate files without pretending QA
passed. Exit 3 is a configuration failure and must be fixed.
Summarize created files, proven commands and outcome contracts, selected
concerns, downgrades, and active enforcement behavior.
