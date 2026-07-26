# qa-skills coherency revisions — design

Date: 2026-07-26
Status: approved for planning

## Context

A coherency review of the repo found the architecture sound (vocabulary,
contracts, gate implementation, and docs all agree) but identified seven
UX/coherency issues. Each was brainstormed and decided individually; this
document records the approved design.

## 1. Command renames

The `qa-report` (code) / `qa-review` (plan) pair is the one real vocabulary
failure: neither name signals its phase, and users guess wrong.

| Current | New | Notes |
|---|---|---|
| `qa-report` | `qa-review-code` | code directory / diff review |
| `qa-review` | `qa-review-plan` | spec / design / plan review |
| `qa-resolve` | `qa-fix` | single command; phase is read from the run's `run.json`, so no code/plan suffix |
| `qa-init` | unchanged | |
| `qa-status` | unchanged | |
| `qa-create-concern` | unchanged | |

Knock-on renames, applied consistently:

- Skill mode names in `SKILL.md` routing: `report` → `review-code`,
  `review` → `review-plan`, `resolve` → `fix`.
- Reference filenames: `references/report.md` → `references/review-code.md`,
  `references/review.md` → `references/review-plan.md`,
  `references/resolve.md` → `references/fix.md`.
- Every doc example (README, example-run, pressure-scenarios, templates,
  status recovery commands, resume commands emitted by the skill).
- Pi extension nudge text (`Use /qa-review-code …`).

`qa-fix` deliberately stays one command: the run directory argument's
`run.json` records the phase, so a code/plan suffix would duplicate known
state and add a wrong-command error mode.

This is a breaking rename; bump the package version (0.2.0 → 0.3.0).
No back-compat aliases — the package is young and unpublished.

## 2. Command file layout and the `/qa:qa-` stutter

`commands/` (Claude Code plugin) and `prompts/` (Pi) are byte-identical
five-line forwarding stubs with no sync mechanism, and the plugin namespace
produces the stutter `/qa:qa-report`.

- `commands/` drops the `qa-` filename prefix. Claude Code surface becomes
  `/qa:review-code`, `/qa:review-plan`, `/qa:fix`, `/qa:init`, `/qa:status`,
  `/qa:create-concern`.
- `prompts/` keeps the prefix (`/qa-review-code`, …) because Pi's namespace is
  flat and bare `/fix` or `/status` would be ambiguous.
- Stub *contents* remain identical across the pair. Each stub gains one
  comment line naming its sibling file as the sync obligation. No build step,
  no symlinks — six five-line files do not justify machinery.
- Docs teach the mapping as "Pi: `/qa-<name>`; Claude Code: `/qa:<name>`".

## 3. Session-aware enforcement (gate weight)

Today the Stop hook demands a fresh green run on every stop, including
sessions that changed nothing. The gate itself stays exactly as strict — it is
the CI/manual truth. Enforcement adapters become session-scoped:

- **Claude Code:** a new SessionStart hook runs
  `./qa/gate.sh fingerprint .` (when `qa/gate.sh` exists) and writes the
  result to a session-scoped baseline file. The Stop hook recomputes the
  fingerprint and compares: equal → exit 0 without running the gate (the
  session changed nothing); different or no baseline → run `gate.sh code`
  exactly as today.
- **Pi:** the extension captures the baseline fingerprint at extension
  init and performs the same compare-then-gate at `agent_settled`.
- Baseline storage: one file per session in the OS temp directory, named from
  the `session_id` field both hooks receive in their JSON input
  (e.g. `$TMPDIR/qa-gate-baseline-<session_id>`). A missing or unreadable
  baseline fails open into the full gate run, never into a silent pass.
- A session that *starts* in a dirty-but-red state and changes nothing skips
  the gate; this is intended (the mess predates the session).
- `hooks/hooks.json` gains the SessionStart entry; a new adapter script
  handles baseline capture.

Docs: the README's enforcement section states plainly, up front, (a) the
cost model — a fresh green run is owed whenever a session that changed the
project stops — and (b) the escape hatch — delete `qa/gate.sh` /
`qa/gate.mjs` to deactivate.

## 4. Contracts split (agent doc vs implementation spec)

`references/contracts.md` (~18KB) mixes the agent-facing behavioral contract
with implementation detail only `gate.mjs` and its tests need. It is loaded
into every review/status/fix context.

- `references/contracts.md` **keeps** (slimmed): `run.json` field meanings,
  profiles and concern selection rules, selector and resume semantics, the
  diff path-union recipe (the agent builds the scoped file list), the
  `run-create` / `run-transition` / fingerprint helper command forms, and the
  canonical report contract.
- New `docs/SPEC.md` **takes**: fingerprint frame encoding and hashing order,
  the exact target normalization algorithm, glob validation/rejection rules,
  comparator definitions, and any other byte-level normative detail. It is
  cross-referenced from `contracts.md` ("identity computation is the gate's
  job; see `docs/SPEC.md` when modifying `gate.mjs`") and cited by the tests.
- No content is deleted, only relocated. The split line is "what the agent
  does" vs "what the gate does", so the two files do not duplicate each other
  and drift risk is low.

## 5. Default selector: `all`

Omitting the selector currently means `next` (one concern, then stop). A user
running a review expects the review to run.

- Omitted selector now means `all` for both `qa-review-code` and
  `qa-review-plan`. `next` remains available for deliberate incremental work.
- The isolation contract is unchanged: with fresh contexts, `all` fans out one
  context per concern under one coordinator; without isolation it processes
  one concern, persists, and hands back the exact `--run` resume command —
  i.e. the worst case of the new default is the old default's behavior.
- Docs: the quick start teaches the bare command, sets the expectation of one
  report per concern (N fresh contexts), and demotes the `qa-status`-paste
  loop to an "if interrupted" note — the skill already hands back the resume
  command itself when it stops early.
- `contracts.md` selector rules, `SKILL.md`, both mode references, and
  example-run update accordingly.

## 6. Fix-verify loop

After `qa-fix`, edits make the run historical and verification requires a new
full run. That is the invariant, not accidental cost — the gate requires the
newest run to be complete for the full recomputed concern set, so partial
"verify just this slug" runs cannot satisfy it and are not offered.

- `qa-fix`'s final step, after the last failing concern is resolved: offer to
  launch the verification run, pre-filled with the historical run's exact
  recorded target, profiles, and diff base. One user confirmation; never
  auto-started.
- `references/fix.md` and `references/example-run.md` state that verification
  is always a new full run and show the exact command.

## 7. Plan-review prompting

Plan gating stays manual (a plan run freezes repo state and stales on the
first implementation edit, so no stop-time hook can enforce it). Instead the
skill prompts the user at two concrete moments, never blocking:

1. **Init handoff:** when plan-phase concerns were installed, the summary
   includes one line: plan concerns are checked only when you run
   `/qa:review-plan <spec>` before implementing (or `./qa/gate.sh plan`
   manually).
2. **Code-run start:** when a `qa-review-code` run is created in a project
   that has plan-phase concerns but no completed plan run, the summary
   includes one line: "This project defines plan-phase concerns and no plan
   review is recorded; if this work followed a spec, run
   `/qa:review-plan <spec>`."

No CI recipe section and no SessionStart plan-status reporting (the plan gate
is red almost always by design; reminding every session would be noise).

## Out of scope

- Narrowing the staleness radius (root fingerprint stays; narrowing re-opens
  the falsely-green-after-unrelated-change hole).
- Relaxed gate mode, subset runs, back-compat command aliases.
- Any change to gate exit codes, run/report schema (v2), or concern
  frontmatter.

## Testing

- Update the existing suite (117 tests) for renames and the `all` default.
- New tests: SessionStart baseline capture + Stop compare (green skip, dirty
  full-gate, missing-baseline fails open) for the Claude adapter; equivalent
  behavior for the Pi extension; bare-selector-means-`all` semantics;
  `qa-fix` verify offer uses exact recorded identity; direct `gate.sh`
  invocations behave exactly as before (no session awareness in the gate).
