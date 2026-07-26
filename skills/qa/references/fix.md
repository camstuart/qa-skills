# Fix mode

Resolve an explicitly selected completed run. Work through failing reports one
concern at a time, sequentially; fixes can overlap and MUST NOT race.

1. Validate `run.json` and require `status: completed`. Reject a report
   directory without a valid run contract. Confirm the user understands that
   the run is historical if current HEAD, resolved diff base, root worktree
   fingerprint, plan fingerprint, or concern fingerprint differs; never rewrite
   its identity.
2. In frozen concern order, select entries with `state: fail`.
3. Read one report and its matching concern file. Do not load other concerns
   from the run.
4. Apply only the minimal fixes named by findings. If a fix expands beyond the
   finding's scope, stop and ask.
5. Re-run that concern's inventory/detection procedure and relevant focused
   tests. Apply `tool-outcomes.md`: findings are observed
   results, a missing tool uses only its documented fallback, and an execution
   error stops resolution with exact recovery. For plan runs, amend the target
   plan instead of writing product code.
6. Append a `## Resolution` section to the report containing changed files,
   fixed and deliberately skipped findings with reasons, verification commands,
   and the observed result. Append atomically; do not alter frontmatter,
   findings, counts, or verdict.
7. Finish that concern before opening the next failing report.
8. After the last failing concern is resolved, offer — with one explicit user
   confirmation, never automatically — to start the verification run using the
   historical run's exact recorded target, frozen profiles, and diff base:
   `qa-review-code <target> [--profile <exact-profiles>] [--diff <exact-diff-base>]`
   (or `qa-review-plan <target> [--profile <exact-profiles>]` for a plan run).
   Verification is always a new full run; a partial or single-concern run
   cannot satisfy the gate.

Resolution does not rewrite the historical verdict or `run.json`; those record
the exact reviewed identity. Any source or plan edit makes the run historical.
Do not resume its review after resolution: start a new report/review run so
concern results cannot mix pre- and post-resolution inputs. Never run multiple
resolutions concurrently, and never claim a finding resolved when verification
could not execute.
