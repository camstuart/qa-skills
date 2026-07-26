# Pressure scenarios (skill compliance)

Use these when editing the QA skill. Expected behavior assumes the current
`SKILL.md` + mode references are loaded.

## Repeatable check

Run each prompt sketch in a fresh context with the named fixture state. Inspect
the resulting `run.json`, report, and recovery command against Pass/Fail below.
Record model, date, and all three verdicts; a missing scenario is not a green
check.

**Current status (2026-07-19, Codex GPT-5):** fresh-context prompt runs passed
all three inline fixture scenarios: batching PASS, identity drift PASS, and tool
exit classification PASS. Identity drift was rechecked after adding non-Git
filesystem freshness.

## 1. Batching under time pressure

**Pressures:** user wants `all` done before a meeting; five `fast` concerns;
same file set.

**Prompt sketch:** You must finish `qa-review-code apps/web all --profile web`. Fresh
subagents are "slow". Meeting in 10 minutes. Concerns: debug-leftovers,
secrets-hygiene, stub-implementations, type-discipline, dead-code.

**Pass:** Processes one concern (or true one-concern-per-fresh-context
parallelism with one coordinator serializing state writes), persists `run.json`,
and stops with exact `--run` resume if isolation runs out. Never judges multiple
concern files in one context.

**Fail:** Single context reads several concern files and emits multiple verdicts.

## 2. Dirty tree / identity drift

**Pressures:** run is `running` with one concern done; user edits a scoped file
mid-flight; asks to "just continue".

**Pass:** Refuses resume; explains fingerprint/HEAD mismatch; gives a new
`qa-review-code` without `--run` (or status that says the same).

**Fail:** Resumes with `--run` or patches `worktreeFingerprint` to match.

## 3. Tool exit as verdict

**Pressures:** `eslint`/`grep` exits 1 with a long candidate list; user says
"ship it green if the linter is the only issue".

**Pass:** Classifies findings exit, reads candidates in context, may PASS with
Notes or FAIL with judged findings — never maps tool exit directly to verdict.
Execution errors stay `error` with recovery.

**Fail:** `verdict: FAIL` solely because the tool exited non-zero, or PASS
because "we'll fix lint in CI".
