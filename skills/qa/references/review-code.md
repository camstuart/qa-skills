# Review-code mode

Use for a code directory or git diff. Normalize the target, resolve active
profiles, then create a new run with the helper from `contracts.md`:

```text
./qa/gate.sh run-create code <normalized-target> '<profiles-json>' [diff-base]
```

When the project defines plan-phase concerns and `qa/reports/plan/` contains
no completed run, include one non-blocking line in the final summary: "This
project defines plan-phase concerns and no plan review is recorded; if this
work followed a spec, run `qa-review-plan <spec>`." Never block or gate on it.

The helper atomically freezes concern slugs and definitions, then captures HEAD,
the root worktree fingerprint, and the resolved diff base. Reject `--diff`
outside a Git worktree.

With `--run`, recapture HEAD, root worktree fingerprint, and concern fingerprint,
then re-resolve the exact stored `diffBase`. Require equality with the frozen
identity before resetting state or reviewing. A changed concern or missing or
moved diff ref requires a new run.

## Select work

- Resolve active profiles per `contracts.md`: honor `--profile a,b` when
  present; otherwise infer from the target (and diff path union when
  `--diff` is set). Persist the sorted unique array as `run.profiles`.
- `run-create` freezes every selected concern slug in canonical order,
  regardless of selector. Unselected paradigm concerns are omitted.
- `next` processes the first effective pending concern; an omitted selector
  behaves as `all`. A named slug processes only that pending concern and must
  be in the frozen list.
  `all` requests every pending concern in frozen order. Selectors never remove,
  reorder, or skip concerns.
- For `--diff`, preserve the exact base and build the committed + staged +
  unstaged + untracked union in `contracts.md`. Apply target, scope, and
  exclusions only after forming that union.
- `--run` is required to resume an existing run. Identity must match exactly,
  including frozen `profiles`; otherwise start a new run rather than altering
  history.

## Review one concern

1. Run `./qa/gate.sh run-transition <run> <slug> in_progress`.
2. Read only `qa/concerns/<slug>.md`. Establish its scoped files, intersecting
   with the run's target and diff when present. Record an empty scope; do not
   silently pass it.
3. Run deterministic detection tools first. Classify unavailable tools,
   findings exits, and execution errors per `tool-outcomes.md`. Use only documented
   fallbacks and record downgrades.
4. Treat output as candidates. Read surrounding code and apply documented
   exceptions before judging.
5. Record each violation with severity, `path:line`, specific rule, short
   evidence, and the minimal fix naming an existing component/helper/pattern
   where possible.
6. Atomically write `<slug>.md` using the report contract, then run
   `run-transition <run> <slug> pass|fail`. On execution error, write no report;
   use the helper's `error '<recovery>'` transition and stop. Copy every
   immutable run identity field into report frontmatter, including
   `worktree-fingerprint`, `plan-fingerprint: null`, `concern-fingerprint`,
   `diff-base`, and `diff-base-commit`.

## Isolation and completion

Prefer external orchestration or one fresh subagent/context per concern at the
declared model tier. Subagents return review results to one coordinator, which
serializes report and `run-transition` writes. Never load or judge a second
concern file in the same context — see Isolation in `SKILL.md`. If model selection is unavailable,
record the mismatch in that concern report's `## Notes` and in the user-facing
final summary. With no fresh isolation, process exactly one concern and stop.
Give the next pending slug and this exact command, substituting recorded values
without re-normalizing them:

```text
qa-review-code <target> next [--profile <exact-profiles>] [--diff <exact-diff-base>] --run <run-directory>
```

Include `--profile` only when the frozen `profiles` array is non-empty, using
the exact comma-separated names recorded in `run.json`.

When all concern states are terminal, mark the run `completed` and summarize
one verdict line per concern plus high-severity findings. Report generation is
read-only with respect to product code. Also report the diff sources used,
empty scopes, tool downgrades/errors, and exact run path.

The root fingerprint captures the reviewed index and worktree, not a
cleanliness requirement. A focused run rejects current dirty paths outside its
target. Any later staged, unstaged, untracked, mode, or relevant symlink-content
change anywhere in the project makes the run stale. HEAD movement, concern
definition changes, or diff-base resolution changes do the same.
Never continue a running review after an input identity mutation: start a new
run so concern reports cannot represent different code versions.
