---
name: qa
description: Use when asked to set up project QA concerns, audit code or a plan against project conventions, resume or inspect a QA run, resolve QA findings, or create a concern, including qa-init, qa-review-code, qa-review-plan, qa-status, qa-fix, and qa-create-concern requests.
---

# QA

Review one project-owned concern at a time. Concerns cover two phases:
`plan` (specification or design) and `code` (a directory or diff).

## Route the request

| Command-shaped request | Summary | Load |
|---|---|---|
| `qa-init` | Set up project concerns | `references/init.md`, `references/tool-outcomes.md`, `references/catalogue.md` |
| `qa-review-code <directory> [concern\|next\|all] [--profile <names>] [--diff <base>] [--run <run-directory>]` | Review code or a diff | `references/review-code.md`, `references/contracts.md`, `references/tool-outcomes.md` |
| `qa-review-plan <plan-file> [concern\|next\|all] [--profile <names>] [--run <run-directory>]` | Review a spec, design, or plan | `references/review-plan.md`, `references/contracts.md`, `references/tool-outcomes.md` |
| `qa-status [run-directory]` | Inspect progress and the next concern | `references/status.md`, `references/contracts.md` |
| `qa-fix <run-directory>` | Fix findings from a completed run | `references/fix.md`, `references/contracts.md`, `references/tool-outcomes.md` |
| `qa-create-concern [topic]` | Add or refine a project rule | `references/create-concern.md`, `references/tool-outcomes.md`, `references/catalogue.md` |

Ask one focused question only when the target or intended mode is genuinely
ambiguous. Load only the files listed for the selected mode. For a concrete
walkthrough, see `references/example-run.md`.

## Use another workflow when

- A one-off PR nit or style preference with no project rule to encode
- Checks already enforced reliably in CI (prefer linking those from a concern
  rather than re-running them ad hoc)
- Broad architecture redesign with no stable concern set yet — brainstorm or
  design first, then `qa-create-concern` / `qa-init`
- Continuing a run after HEAD, worktree, concern definitions, plan bytes, or
  diff-base identity changed — start a new run instead of forcing resume

## Invariants

- A concern is the unit of isolation. Review only one concern per fresh
  context; ignore unrelated issues.
- The target project's `qa/concerns/*.md` files are authoritative, living rules.
- Deterministic tools produce candidates, not verdicts. Read surrounding code
  or plan text before recording a finding.
- Create runs and change concern state with `qa/gate.sh run-create` and
  `run-transition`. `references/contracts.md` defines identity and report shape.
- Resolve failing concerns sequentially because fixes can overlap. Independent
  reviews may run in isolated parallel contexts, but one coordinator serializes
  every report and `run-transition` write.
- If fresh isolation is unavailable, process one concern, persist state, then
  stop and give the exact `qa-review-code` or `qa-review-plan` command with `--run`.
- Classify tool outcomes exactly as defined in `references/tool-outcomes.md`.

## Shared concern contract

Each `qa/concerns/<slug>.md` has YAML frontmatter:

```yaml
concern: <slug>
tier: fast | standard | frontier
phases: [plan, code]
applies: [always]                 # or paradigm profiles: [workers], [web, mobile]
scope: ["<glob>"]
exclude: []                        # add only project-specific exclusions
languages: [ts, go, py]           # which detection blocks to run
failure-threshold: high
# plan-tier: frontier              # optional
```

`applies: [always]` selects the concern for every run whose target can match
its scope. Any other token must name a profile in `qa/profiles.json`.
`languages` chooses detection blocks; it does not select the concern. `fast`
is tool-backed judgment, `standard` is contextual judgment over an inventory,
and `frontier` is architectural or cross-cutting judgment. Scope glob syntax is
defined in `references/contracts.md` and validated by the gate.

Authoring templates: `../../templates/concern-minimal.md` (first concern /
greps-only) and `../../templates/concern-example.md` (full outcome contracts).

## Isolation contract

A review context completes exactly one concern: load one concern file and judge
its candidates. The coordinator persists its report/state before starting or
accepting another transition. An `all` request repeats that unit in fresh
contexts. If a second concern is about to enter context without isolation,
persist the current state and hand back the resume command.

## Common mistakes

| Symptom | Fix |
|---|---|
| Wrong profile noise (workers rules on a UI pass) | Pass `--profile` or fix `applies` / `profiles.json` |
| Stale resume / mixed input versions | New run; never mutate frozen identity |
| Empty scope silently "passed" | Still write a report; Notes must record empty scope |
| `error` turned into PASS or findings | Execution errors stop with recovery; no report |
| New concern missing from active run | Freeze is immutable; start a new run after edit |

## Portable package paths

Resolve paths from this file's directory in both Claude Code and Pi packages:
mode references are `references/*.md`, the catalogue is
`references/catalogue.md`, and concern templates are
`../../templates/concern-minimal.md` and
`../../templates/concern-example.md`. Do not assume a harness-specific plugin
root variable.
