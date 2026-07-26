# Review-plan mode

Use for a specification, design, proposal, or implementation plan. Normalize
the project-relative document, resolve active profiles, then create the run:

```text
./qa/gate.sh run-create plan <normalized-target> '<profiles-json>'
```

The helper atomically freezes concern slugs and definitions, repository
inventory identity, and the exact plan bytes. Outside Git, only commit identity
is null; filesystem, plan, and concern fingerprints remain required.

With `--run`, recapture current full `HEAD` (or `null`), root worktree
fingerprint, plan fingerprint, and concern fingerprint. Require all
four to equal immutable run identity before resetting state or reviewing.
Changed plan bytes, concern definitions, or repository inventory inputs require
a new run. Every new run resolves
profiles per `contracts.md` (prefer `--profile` for focused plan review; with
no flag, activate every configured profile), freezes `run.profiles`, and
freezes selected concern slugs with the ascending JavaScript code-unit
comparator `a < b ? -1 : a > b ? 1 : 0`, even when a named selector is
supplied. Unselected paradigm-specific concerns are omitted.

Selector behavior matches review-code mode: `next` processes the first effective
pending concern (an omitted selector behaves as `all`), a slug processes only
that pending concern, and `all` requests all pending concerns in frozen order.
The selector never changes
the frozen list or marks other concerns skipped.

For each concern in isolated context:

1. Run `./qa/gate.sh run-transition <run> <slug> in_progress`.
2. Read the concern and target document.
3. Run only inventory commands that establish existing repository choices.
   Do not run violation scans against code that does not exist yet. Classify
   unavailable tools, findings exits, and execution errors per `tool-outcomes.md`.
4. Answer the concern's plan-review questions using the inventory as ground
   truth. Use `plan-tier` when present, otherwise `tier`.
5. Write findings against named plan sections. Every fix begins
   `Amend the plan:` and says exactly what constraint or decision to add.
6. Add `## Constraints for implementation` with short imperative bullets,
   atomically write the canonical report, then run
   `run-transition <run> <slug> pass|fail`. On execution error, write no report;
   use the helper's `error '<recovery>'` transition and stop. Repeat the immutable starting
   commit, root `worktree-fingerprint`, `plan-fingerprint`,
   `concern-fingerprint`, and null diff fields in report frontmatter.

Independent concern reviews may run in parallel only when each receives a
fresh context containing the target document and one concern, then returns its
result to one coordinator that serializes report and state writes. Never load
or judge a second concern file in the same context — see Isolation in `SKILL.md`.
Otherwise review exactly one, persist the run, and stop for a clean resume.
Give the next pending slug and exact command:

```text
qa-review-plan <target> next [--profile <exact-profiles>] --run <run-directory>
```

Include `--profile` only when the frozen `profiles` array is non-empty, using
the exact comma-separated names recorded in `run.json`.

Complete and summarize the run according to `contracts.md`. Offer to copy
constraints into the plan only after all reports are complete; doing so is a
separate user-approved edit and makes the existing run historical. Include
empty inventories, tool downgrades/errors, and the exact run path in the
summary. Never continue a running review after plan bytes or other immutable
input identity changes; start a new run so concern reports cannot mix plan
versions.
