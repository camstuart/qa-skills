---
concern: <slug>
tier: fast | standard | frontier
phases: [plan, code]
applies: [always]
scope: ["<glob matching this repo>"]
exclude: []
languages: [ts, go, py]
failure-threshold: high
# Optional: use only when plan review needs a higher tier.
plan-tier: frontier
---

<!--
Full concern template: plan+code, multiple languages, CI-grade outcome
contracts. For a first concern or greps-only code rule, start from
concern-minimal.md instead.
-->

# <Concern title>

## Rule
<What must be true and why it matters to this project. One short
paragraph, written so a reviewer with no history here applies it the
same way you would.>

## Scope
`applies` selects whether this concern belongs in a run (`always`, or one or
more names from `qa/profiles.json` such as `workers` / `web` / `mobile` /
`ui`). Files are then matched by the globs above. Explicit exclusions and why:
- <pattern> — <reason>

## Inventory
Commands that establish what already exists. Used by BOTH phases.

Repeat this outcome contract immediately beside every command:
- Executable/version: `<non-installing check and expected tool/version>`
- Timeout: `<duration>`
- Success exits: `<codes and valid output shape>`
- No-findings exits: `<codes and meaning, or "n/a">`
- Findings exits: `<codes and candidate meaning, or "n/a">`
- Execution error: `<all other exits, timeout, signal, or malformed output>`
- Fallback: `<exact condition and command, or "none">`

If a fallback command exists, give it a second complete outcome block with the
same seven fields; it is also an inventory/detection command.

```bash
# <what this lists — e.g. exported components, public helpers>
<command>
```

## Detection (code phase)
Deterministic tools first; their output is the candidate list.
Candidates are not verdicts — judge each in surrounding context.

### ts
- Executable/version: `<e.g. test -x ./node_modules/.bin/tool && ./node_modules/.bin/tool --version>`
- Timeout: `<duration>`
- Success exits: `<codes and valid output shape>`
- No-findings exits: `<codes and meaning, or "n/a">`
- Findings exits: `<codes and candidate meaning, or "n/a">`
- Execution error: `<all other exits, timeout, signal, or malformed output>`
- Fallback: `<only when the primary executable is unavailable; exact command or "none"; add its full outcome block>`
```bash
<tool command>
```
### go
- Executable/version: `<safe PATH check and version command>`
- Timeout: `<duration>`
- Success exits: `<codes and valid output shape>`
- No-findings exits: `<codes and meaning, or "n/a">`
- Findings exits: `<codes and candidate meaning, or "n/a">`
- Execution error: `<all other exits, timeout, signal, or malformed output>`
- Fallback: `<condition and exact command, or "none"; add its full outcome block>`
```bash
<tool command>
```
### py
- Executable/version: `<safe PATH check and version command>`
- Timeout: `<duration>`
- Success exits: `<codes and valid output shape>`
- No-findings exits: `<codes and meaning, or "n/a">`
- Findings exits: `<codes and candidate meaning, or "n/a">`
- Execution error: `<all other exits, timeout, signal, or malformed output>`
- Fallback: `<condition and exact command, or "none"; add its full outcome block>`
```bash
<tool command>
```

Then, per candidate, check: <what to read in context to decide>.

## Plan review (plan phase)
Run the Inventory commands, then check the plan against:
- <question 1 — e.g. does every proposed X name an existing Y?>
- <question 2>
Findings reference plan sections; fixes phrased as "Amend the plan: ...".

## Examples
**Violation:**
```
<realistic bad example>
```
**Conforming (from this codebase):**
```
<real example lifted from the repo, with its path>
```

## Exceptions
Add here whenever a pass produces a false positive.
- <exception> — <why allowed>

## Report
The run is recorded in
`qa/reports/<phase>/<YYYYMMDD-HHMMSS>/run.json`. Write this concern's report
beside it:

- code phase → `qa/reports/code/<YYYYMMDD-HHMMSS>/<slug>.md`
- plan phase → `qa/reports/plan/<YYYYMMDD-HHMMSS>/<slug>.md`

Use the canonical run and report contracts in the QA skill's
`references/contracts.md`. The deterministic output is a candidate list;
`PASS` or `FAIL` is the verdict after contextual review. Report frontmatter
must copy the run's immutable `starting-commit`, `worktree-fingerprint`,
`plan-fingerprint`, `concern-fingerprint`, `diff-base`, and `diff-base-commit`
exactly, including required `null` values. Every Git run fingerprints project
root `.`; plan runs also fingerprint the exact plan bytes. Every run fingerprints
the selected concern definitions. Non-Git runs use null starting commit identity
and a filesystem worktree fingerprint. Never combine reports produced from
different input identities in one run. Severity guide:
- **high**: <...>
- **medium**: <...>
- **low**: <...>
