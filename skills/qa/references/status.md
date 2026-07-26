# Status mode

Status is read-only. It inspects canonical state; it does not infer state from
report filenames.

1. If the user supplies a run path, validate that run's `run.json`.
2. Otherwise list timestamped run paths newest first. Select one only when the
   request supplies enough phase, target, diff-base token and commit, starting
   commit, worktree fingerprint, plan fingerprint, and concern fingerprint to
   match exactly one valid run; otherwise ask the user to choose. Status may
   discover runs, but resumption always requires the selected path via `--run`.
3. Report all those immutable identity fields (including frozen `profiles`),
   run status, timestamps, and each concern's state in frozen order.
4. Recapture current full `HEAD` (or `null`) and compare it with
   `startingCommit`. Recompute `worktreeFingerprint` with
   `./qa/gate.sh fingerprint .` and require equality with the stored value.
   Outside Git, only `startingCommit` is `null`; the filesystem fingerprint is
   still required.
5. Recompute `concernFingerprint` with
   `./qa/gate.sh concern-fingerprint '<run.concerns-json>'`. A mismatch requires
   a new run in both Git and non-Git projects.
6. For diff-scoped code, re-resolve the exact `diffBase` and require equality
   with `diffBaseCommit`; non-diff code requires both diff fields to be `null`.
   Every code run requires `planFingerprint: null`.
7. For a plan run, run
   `./qa/gate.sh plan-fingerprint <normalized-target>` and compare it with
   `planFingerprint`; require `diffBase` and `diffBaseCommit` to be `null`.
   `planFingerprint` remains required outside Git. Any current identity
   mismatch requires a new run and must not be repaired in place.
8. Compute an effective state without mutating `run.json`: treat every stale
   `in_progress` or `error` entry as `pending`, exactly as resume would, then
   select the first effective `pending` concern in frozen `concerns` order.
   Report both stored and effective state where they differ. This effective
   concern is the next concern; an earlier stale entry takes precedence over a
   later stored `pending` entry.
9. Flag contract errors, missing reports for `pass`/`fail`, reports attached to
   nonterminal states, and identity mismatches as concerns. Do not repair them
   without explicit approval.

End with the exact run path and one exact recovery:

- Running code run:
  `qa-review-code <target> next [--profile <exact-profiles>] [--diff <exact-diff-base>] --run <run-directory>`
- Running plan run:
  `qa-review-plan <target> next [--profile <exact-profiles>] --run <run-directory>`
- `error`: first state its stored cause and concrete prerequisite to fix, then
  use the matching resume command above.
- Completed run with failures: `qa-fix <run-directory>`.
- Completed run without failures: no recovery required; offer a new run only
  for changed content.
- Aborted or identity-stale run: give a new `qa-review-code`/`qa-review-plan` command
  without `--run`.
- Invalid contract: identify the exact field/file and say not to resume it;
  require explicit approval for repair or start a new run.

Never call an aborted run resumable, infer completion from filenames, or give a
command that drops the recorded diff base. Do not call a target stale merely
because it was initially dirty: an unchanged recorded fingerprint is current
and may be green; later index or worktree content changes make it stale.
Changed plan bytes, HEAD, worktree state, or diff-base resolution invalidate
resume and require a new run, preventing mixed concern reports across input
versions.
