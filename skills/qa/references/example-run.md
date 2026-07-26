# Example run (worked walkthrough)

Minimal illustration of identity → one concern → resume. Field rules live in
`contracts.md`; copy shapes from there, not from this sketch alone.

## 1. Start a code run

```text
qa-review-code apps/web next --profile web
```

Creates (UTC timestamp fixed at creation):

```text
qa/reports/code/20260719-071200/
  run.json
```

`run.json` (abridged; full required shape is in `contracts.md`):

```json
{
  "schemaVersion": 2,
  "phase": "code",
  "target": "apps/web",
  "profiles": ["web"],
  "concerns": ["boundaries", "reuse"],
  "diffBase": null,
  "diffBaseCommit": null,
  "startingCommit": "0123456789abcdef0123456789abcdef01234567",
  "worktreeFingerprint": "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "planFingerprint": null,
  "concernFingerprint": "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "status": "running",
  "perConcern": {
    "boundaries": { "state": "pending", "report": null, "error": null },
    "reuse": { "state": "pending", "report": null, "error": null }
  }
}
```

## 2. Review exactly one concern

In a fresh context: read only `qa/concerns/boundaries.md`, run its detection,
judge candidates in surrounding code, then write `boundaries.md` and set that
entry to `pass` or `fail`.

Report finding shape:

```markdown
### [high] apps/web/src/api.ts:42 — imports infra from UI layer
Rule broken: UI must not import from `packages/server/**`
Evidence: `import { db } from "@acme/server/db"`
Fix: Depend on an existing apps/web API client or shared types package instead
```

If isolation is unavailable after that concern, stop and hand back:

```text
qa-review-code apps/web next --profile web --run qa/reports/code/20260719-071200
```

## 3. Inspect and resume

```text
qa-status qa/reports/code/20260719-071200
```

Status reprints immutable identity, stored vs effective pending state, and the
same exact resume command. Identity mismatch → new run without `--run`.

## 4. After the run completes with failures

```text
qa-fix qa/reports/code/20260719-071200
```

Fix one failing concern at a time, append `## Resolution`, then start a **new**
`qa-review-code` for verification — do not resume the historical run.
`qa-fix` offers this verification run itself when the last failure is
resolved — accept it or run the command above.
