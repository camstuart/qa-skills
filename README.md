# qa-skills

Concern-by-concern QA for coding agents. Reviews one project-owned rule at a
time against code or a plan, with deterministic tools producing candidates and
the agent judging the verdict.

Works with:

- Claude Code (plugin commands are namespaced without the `qa-` prefix, for
  example `/qa:review-code`)
- Pi (prompt commands are `/qa-review-code`, `/qa-review-plan`, and so on)

Requires Node.js 18 or newer. Git is optional except for diff-scoped reviews.
Installing the package is inert until `qa-init` creates a project gate.

## How it works

Four words carry the whole system:

- A **concern** is one project rule, stored as `qa/concerns/<slug>.md`
  (for example "no swallowed errors"). You own the rules; the agent applies them.
- A **profile** names a paradigm in your repo and maps it to paths
  (`workers` → `workers/**`). Concerns declare which profiles they apply to.
- A **run** freezes a set of concerns for one target and reviews them one at a
  time, writing one report per concern under `qa/reports/`.
- The **gate** (`qa/gate.sh`) is a deterministic checker: it exits green only
  when the newest run is complete, contract-valid, and still matches the code
  it reviewed.

The gate proves that the configured review was completed against frozen inputs;
it cannot prove that an agent's judgment was correct. Concern quality, tool
coverage, and model capability still determine review quality.

Git projects fingerprint Git state. Non-Git projects recursively fingerprint
project files; this is correct but may be slower on very large trees.

## Install

Node.js 18+ must already be available. Both harnesses install directly from
GitHub; a local checkout is only needed for development.

### Claude Code

Persistent install from GitHub (the repo is its own single-plugin
marketplace):

```text
/plugin marketplace add camstuart/qa-skills
/plugin install qa@qa
```

Confirm `/qa:init` appears in the slash-command menu. For development on a
local checkout, start a session-only instance instead:

```bash
claude --plugin-dir /absolute/path/to/qa-skills
```

### Pi

```bash
pi install https://github.com/camstuart/qa-skills
# or, for one project:
pi install -l https://github.com/camstuart/qa-skills
```

Restart Pi and confirm `/qa-init` appears. The first command installs globally;
`-l` installs only for the current project. A local checkout path
(`pi install /absolute/path/to/qa-skills`) works the same way for development.

## Quick start

Examples use Pi command spelling. In Claude Code, drop the `qa-` prefix and
use the plugin namespace (`/qa-review-code` becomes `/qa:review-code`).
`qa-init` asks you to approve profiles and starter concerns, then activates
the Stop gate.

1. In the target repo: `/qa-init`
2. Review the generated `qa/profiles.json` and `qa/concerns/*.md`
3. Review the whole current change set — one report per concern, each in a
   fresh context:

```text
/qa-review-code .
```

4. If the run is interrupted, the command hands back the exact resume
   command (also available from `/qa-status`); run it until the run
   completes.
5. Fix failures with `/qa-fix qa/reports/code/<DATETIME>`; when the last
   failure is fixed it offers the verification run (always a new full run).

Selectors:

| Selector | Meaning |
|---|---|
| omitted or `all` | Review every pending concern, using fresh isolated contexts when available |
| `next` | Review only the next pending concern |
| `<concern>` | Review one named pending concern |

Focused and diff-scoped reviews are also available:

```text
/qa-review-code apps/web --profile web
/qa-review-code . --diff main --profile web,workers
```

A focused run is rejected when uncommitted files exist outside its target; use
`.` or isolate the unrelated work. Review a plan before implementation with:

```text
/qa-review-plan openspec/changes/add-button/design.md --profile ui
```

For a concrete one-concern → resume → fix walkthrough, see
[`skills/qa/references/example-run.md`](skills/qa/references/example-run.md).

## Enforcement — and turning it off

Running `qa-init` activates the packaged checks for that project by creating
`qa/gate.sh`. Once active:

- Claude Code's Stop hook blocks completion while code QA is actionable and
  feeds the gate's recovery message back to the agent.
- Pi re-checks every stop while the gate is red (at most two consecutive
  follow-up reminders), resets when the gate becomes green, and then
  re-checks only when the project fingerprint changes.

The hooks enforce only the `code` phase. Plan-phase gating
(`./qa/gate.sh plan` or `all`) is for manual use or CI: a plan run freezes the
whole repository's state and goes stale on any change, so it is not suitable
for a stop-time check while implementation is underway.

The gate is a project-level invariant with a session-aware valve: a
SessionStart hook records the project fingerprint, and the Stop hook skips
the gate when a session that changed nothing stops. Any session that changed
the project owes a fresh, green code run before it stops. Every run
fingerprints the project root, so changes outside a focused target make it
stale. This is deliberately strict; if it is too strict for a repo,
deactivate it: delete `qa/gate.sh` and `qa/gate.mjs` (or the whole `qa/`
directory). Without `qa/gate.sh` the installed package is inert again.

## Monorepo scoping

Concerns are selected with two axes:

| Axis | Field | Purpose |
|---|---|---|
| Belonging | `applies` + run `profiles` | Whether the concern is in this review at all |
| Looking | `scope` / `exclude` | Which files to inspect after selection |
| Detection | `languages` | Which tool/grep blocks to run |

### Always vs paradigm-specific

```yaml
# Cross-cutting: secrets, stubs, test integrity, debug leftovers
applies: [always]

# Workers-only (Cloudflare Workers, Durable Objects, bindings)
applies: [workers]

# UI surfaces shared by web and mobile
applies: [ui]

# Web app only
applies: [web]
```

`always` concerns run on every review, then still respect their `scope`.
Paradigm concerns are omitted entirely when that profile is inactive — they do
not produce empty-scope noise during a UI pass.

### Profiles file

`qa/profiles.json` maps paradigm names to path trees:

```json
{
  "schemaVersion": 1,
  "profiles": {
    "workers": { "paths": ["workers/**", "packages/cf-*/**"] },
    "web": { "paths": ["apps/web/**", "packages/ui/**"] },
    "mobile": { "paths": ["apps/mobile/**", "packages/ui/**"] },
    "ui": { "paths": ["apps/web/**", "apps/mobile/**", "packages/ui/**"] }
  }
}
```

A single-package repo can use `"profiles": {}` and mark every concern
`applies: [always]`.

### How a run chooses concerns

1. Resolve profiles:
   - `--profile web,workers` uses exactly those names
   - otherwise infer from the code target (and changed paths for `--diff`)
   - plan reviews with no `--profile` activate every configured profile;
     pass `--profile ui` (or `workers`) for a focused plan check
2. Freeze `profiles` into `run.json`
3. Select concerns whose `phases` match and whose `applies` is `always` or
   intersects those profiles
4. For each selected concern, intersect `scope` / `exclude` with the target
   (and diff union). Empty file sets still get an honest empty-scope report

Examples for a web + mobile + workers monorepo:

```text
/qa-review-code apps/web
# → profiles: [web] (+ always concerns)

/qa-review-code workers
# → profiles: [workers] (+ always concerns)

/qa-review-code packages/ui --profile ui
# → UI concerns + always; not workers

/qa-review-plan path/to/design.md --profile workers
# → workers + always plan concerns only
```

## Layout in your repo

```text
qa/
├── concerns/           # one markdown file per concern (committed)
├── profiles.json       # paradigm → path trees (committed)
├── reports/
│   ├── code/<DATETIME>/run.json + <concern>.md
│   └── plan/<DATETIME>/run.json + <concern>.md
├── gate.sh             # deterministic gate entrypoint
└── gate.mjs            # gate evaluator (installed beside gate.sh)
```

## Commands

| Command | Purpose |
|---|---|
| `qa-init` | Scan the repo, write profiles and starter concerns, install the gate |
| `qa-review-code <dir>` | Code review for selected concerns |
| `qa-review-plan <plan>` | Plan/design review for selected concerns |
| `qa-status [run]` | Show progress, freshness, and the exact resume command |
| `qa-fix <run>` | Fix FAIL findings one concern at a time |
| `qa-create-concern` | Author a new concern with proven detection |

Claude Code invokes these as `/qa:review-code`, `/qa:review-plan`, `/qa:fix`,
and so on. Pi uses `/qa-review-code`, `/qa-review-plan`, `/qa-fix`.

## Gate

```bash
./qa/gate.sh code
./qa/gate.sh plan
./qa/gate.sh all
```

Exit codes:

- `0` — newest run is complete and fresh for its frozen profiles, project
  state, plan bytes when applicable, and concern definitions
- `2` — actionable QA work remains (missing run, incomplete, stale, FAIL)
- other nonzero — configuration error

A phase that no concern declares is green without any run — a code-only
setup never owes a plan run.

A green workers run does not satisfy a later web-only change set. Start a new
run with the profiles that match the work you just did.

Run and report schema version 2 freezes concern definitions. Runs created by an
older package version are intentionally not resumable; start a new run.

If `run-transition` reports another active transition, retry after that review
finishes. If the reviewing process crashed and no transition is running, remove
only that run directory's `.run-transition.lock`, then retry.

Green means every concern completed and no finding met its configured
`failure-threshold`; lower-severity advisory findings may remain in PASS reports.

## Create a paradigm-specific concern

```text
/qa-create-concern durable object alarms
```

Approve `applies: [workers]`, real worker globs, and proven detection before the
file is written. New concerns default to the minimal template
(`templates/concern-minimal.md`) unless you need plan phase or multi-language
outcome contracts (`templates/concern-example.md`). Calibrate with:

```text
/qa-review-code workers durable-objects --profile workers
```
