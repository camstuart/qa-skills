# Shared run and report contracts

All modes use these contracts. Paths in this document are relative to the
target project, not this package.

## Run location and identity

A run lives at:

```text
qa/reports/<phase>/<YYYYMMDD-HHMMSS>/run.json
```

`phase` is `code` or `plan`. The timestamp is UTC and is fixed when the run is
created. Concern reports are siblings of `run.json` and are named
`<concern>.md`.

`run.json` is the only source of truth for run identity, progress, and
resumption. It MUST have this shape (JSON has no comments; comments below
describe the fields):

```jsonc
{
  "schemaVersion": 2,
  "phase": "code",
  "target": "apps/web",
  "profiles": ["web"],
  "concerns": ["boundaries", "reuse"],
  "diffBase": "origin/main",
  "diffBaseCommit": "0123456789abcdef0123456789abcdef01234567",
  "startingCommit": "0123456789abcdef0123456789abcdef01234567",
  "worktreeFingerprint": "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "planFingerprint": null,
  "concernFingerprint": "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "timestamps": {
    "createdAt": "2026-07-19T07:12:00.000Z",
    "startedAt": "2026-07-19T07:12:00.000Z",
    "updatedAt": "2026-07-19T07:18:00.000Z",
    "completedAt": null
  },
  "status": "running",
  "perConcern": {
    "boundaries": {
      "state": "pass",
      "startedAt": "2026-07-19T07:12:10.000Z",
      "completedAt": "2026-07-19T07:15:00.000Z",
      "report": "boundaries.md",
      "error": null
    },
    "reuse": {
      "state": "pending",
      "startedAt": null,
      "completedAt": null,
      "report": null,
      "error": null
    }
  }
}
```

### Field rules

- `schemaVersion` is the integer `2`. Reject unknown versions; do not guess.
- `target` follows the exact normalization algorithm below. A plan run targets
  the reviewed document; a code run targets the reviewed directory.
- `profiles` is the frozen, ordered list of active paradigm profiles for the
  run. It is a unique array of names from `qa/profiles.json`, sorted with the
  ascending JavaScript code-unit comparator
  `a < b ? -1 : a > b ? 1 : 0`. It never contains the token `always`. An empty
  array means only `applies: [always]` concerns are selected.
- `concerns` is the frozen, ordered list of selected concern slugs. Its slug
  set MUST exactly equal the keys of `perConcern`. Selection is defined in
  Profiles and concern selection below. Sort selected slugs with the same
  code-unit comparator; do not use locale-sensitive comparison. Selectors
  never alter this list.
- `diffBase` is the exact user-supplied git revision for a diff-scoped code run;
  otherwise it is `null`.
- `diffBaseCommit` is the full commit SHA resolved from `diffBase` at creation
  iff this is a diff-scoped code run. It is `null` for non-diff code runs and
  all plan runs.
- `startingCommit` is the full `HEAD` SHA captured at creation, or `null` only
  when the target is not in a git worktree.
- `worktreeFingerprint` is `sha256:` followed by exactly 64 lowercase
  hexadecimal characters for every run. Both phases fingerprint the project
  root `.` so changes outside a focused target cannot leave the project gate
  falsely green. Git projects hash Git state; non-Git projects hash filesystem
  paths, modes, symlink targets, and file bytes.
- `planFingerprint` is `sha256:` followed by exactly 64 lowercase hexadecimal
  characters for every plan run and is `null` for every code run.
- `concernFingerprint` is `sha256:` followed by exactly 64 lowercase
  hexadecimal characters. It freezes the exact bytes of every selected concern
  in `concerns` order, including for non-Git projects.
- Timestamps are UTC RFC 3339 strings. `createdAt` and `startedAt` are set at
  creation; `updatedAt` changes on every state transition; `completedAt` is set
  only for terminal run states.
- Run `status` is `running`, `completed`, or `aborted`.
- Concern `state` is `pending`, `in_progress`, `pass`, `fail`, `error`, or
  `skipped`. Only `pass`, `fail`, and `skipped` are terminal processing states;
  `error` remains resumable. Do not use `skipped` for paradigm mismatch —
  unselected concerns are omitted from the frozen list entirely.
- `report` is a sibling filename and is non-null only for `pass` or `fail`.
  `error` is non-null only for `error`. A skipped concern has neither.

## Profiles and concern selection

Monorepos need two axes:

1. **Where to look** — each concern's `scope` / `exclude` globs.
2. **Whether it belongs** — each concern's `applies` tags plus the run's
   frozen `profiles`.

### `qa/profiles.json`

Installed by init. Shape:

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

Each profile name is a non-empty string other than `always`. Each `paths`
entry is a project-relative forward-slash glob. Supported forms: an exact path
(`workers`), a tree (`workers/**`), and a single-segment `*` (`packages/cf-*/**`).
A path matches a pattern when the path equals the pattern's base, is under that
base, or matches the `*` segment rules above. Profile folders under
`qa/concerns/` are optional human organization only; frontmatter is
authoritative.

### Concern `applies`

Every concern requires non-empty unique `applies`:

- `[always]` — selected for every run, then filtered by `scope` / `exclude`.
- `[workers]` / `[web, mobile]` / … — selected only when the run's `profiles`
  intersects that list.
- Profile tokens must exist in `qa/profiles.json`. `always` is not a profile
  and must not appear in `run.profiles`.

`languages` only chooses which detection blocks to execute after selection.

### Concern scope globs

`scope` is a non-empty unique array; `exclude` is a unique array that may be
empty. Patterns match project-relative forward-slash paths. `*` matches within
one path segment and `**` matches zero or more complete segments. Absolute
paths, backslashes, empty or `.` / `..` segments, partial `**`, `?`, character
classes, and brace expansion are rejected. Excludes win.

### Resolve active profiles

1. If `--profile a,b` is present, use exactly those names after validating each
   against `qa/profiles.json`, de-duplicating, and sorting with the code-unit
   comparator. Do not add inferred names.
2. Otherwise infer:
   - **Code, no `--diff`:** profiles whose `paths` intersect the normalized
     target tree. Target `.` activates every configured profile.
   - **Code, with `--diff`:** profiles whose `paths` intersect any path in the
     committed/staged/unstaged/untracked union that is also contained by the
     normalized target. If that intersection is empty, fall back to target-tree
     inference above.
   - **Plan:** path inference rarely helps. With no `--profile`, activate every
     configured profile so plan review stays conservative; prefer an explicit
     `--profile` for focused UI or workers plans.
3. Persist the resulting array as `run.profiles` (possibly empty).

### Select concerns

A concern is selected when:

1. its `phases` includes the run phase, and
2. `applies` contains `always`, or `applies` intersects `run.profiles`.

Unselected concerns are omitted from `run.concerns` and need no report. A
selected concern whose scoped file set is empty still gets a report whose Notes
record the empty scope — that is not a paradigm skip.

Gate evaluation recomputes the selected set from the run's frozen `profiles`
and requires an exact ordered match with `run.concerns`. It does not require
every concern file on disk to appear in every run.

### Exact target normalization

Use the host platform's path operations for resolution, then persist only the
portable result:

1. Compute `root` as the filesystem `realpath` of the project root.
2. Reject an empty input or one containing a NUL byte. If the input is
   absolute, use it as the candidate; otherwise resolve it against `root`
   (never against the process working directory).
3. Require the candidate to exist, then compute its filesystem `realpath`.
   This resolves `.`/`..`, repeated/trailing separators, and every symlink.
   A nonexistent target, broken symlink, or realpath failure is rejected; do
   not create a run for it.
4. Compute `relative = path.relative(root, resolvedTarget)`. Reject when
   `relative` is absolute, equals `..`, or starts with `..` plus the host path
   separator. Thus a symlink inside the project that resolves outside it is
   rejected.
5. Persist `.` when `relative` is empty; otherwise replace host separators in
   `relative` with `/` and persist it with no leading `./` or trailing `/`.

Consequently `src`, `./src`, and `src/` identify the same target. Absolute and
symlinked inputs are accepted only when their resolved target is inside the
real project root, and they persist as that target's canonical project-relative
path.

### Exact worktree fingerprint

`./qa/gate.sh fingerprint <target>` normalizes an existing project-contained
directory and writes only its `sha256:<hex>` fingerprint to stdout. Both run
phases invoke it for project root `.`. In a non-Git project it recursively hashes
the filesystem and excludes generated `qa/reports`. The wrapper and
`qa/gate.mjs` are both required gate installation files.

Use literal Git pathspec magic for the normalized target. When `qa/reports` is
inside that target, append exclusions for `qa/reports` and
`qa/reports/**` to every command below. From the project root, capture these
byte sequences:

1. `git status --porcelain=v1 -z --untracked-files=all -- <pathspecs>`
2. `git diff --cached --binary --no-ext-diff HEAD -- <pathspecs>`
3. `git diff --binary --no-ext-diff -- <pathspecs>`
4. NUL-delimited untracked paths from
   `git ls-files --others --exclude-standard -z -- <pathspecs>`

Sort untracked project-relative paths with the ascending JavaScript code-unit
comparator. For each, capture its UTF-8 path, `lstat` mode rendered in octal,
and either regular-file bytes or the symlink target bytes without following
the symlink. Reject other untracked filesystem types.

Hash deterministic frames in this order: porcelain status, cached binary diff,
unstaged binary diff, then each sorted untracked path's path, mode, and
file/symlink payload. A frame is a 4-byte unsigned big-endian label length, an
8-byte unsigned big-endian payload length, the UTF-8 label, then the payload.
Use the labels implemented by `gate.mjs` as part of schema v2 and prefix the
lowercase SHA-256 digest with `sha256:`.

For both phases, gate evaluation requires current full `HEAD` to equal
`startingCommit` and recomputes the root `worktreeFingerprint`. A run therefore
becomes stale after any staged, unstaged, untracked, or committed repository
change, including changes outside its target. A focused code run may be created
only when every current uncommitted path is inside its target. Generated
`qa/reports` state remains excluded, so writing canonical reports does not
invalidate the run.

### Exact concern fingerprint

`./qa/gate.sh concern-fingerprint '<concerns-json>'` hashes each selected
concern's slug and exact file bytes in frozen order. Compare it with
`concernFingerprint` before status or resume. A mismatch requires a new run.

### Exact plan fingerprint

`./qa/gate.sh plan-fingerprint <target-file>` normalizes an existing
project-contained file using the target algorithm above and writes only
`sha256:` followed by the lowercase SHA-256 digest of the file's exact bytes.
Do not normalize text, line endings, encoding, or metadata. Plan freshness is
determined only by comparing this digest with `planFingerprint`; file and
report mtimes do not make an unchanged plan stale and do not make changed bytes
fresh.

Use the installed helper for every `run.json` creation and transition:

```text
./qa/gate.sh run-create <code|plan> <normalized-target> '<profiles-json>' [diff-base]
./qa/gate.sh run-transition <run-directory> <concern> in_progress
./qa/gate.sh run-transition <run-directory> <concern> pass|fail
./qa/gate.sh run-transition <run-directory> <concern> error '<recovery>'
```

Resolve profiles before `run-create`; pass the sorted frozen array as JSON. The
helper captures identity, selects concerns, creates the timestamped directory,
and writes state atomically. Before a `pass` / `fail` transition, atomically
write the canonical `<concern>.md`; the helper reads its timestamps, validates
its verdict and identity, and completes the run when every concern is terminal.
It rejects stale identity and invalid transitions. A per-run lock prevents lost
parallel updates; one coordinator should serialize transitions. Retry an active
lock after its transition finishes. Remove `.run-transition.lock` only after
confirming its process crashed and no transition is running.
`status` becomes `completed` only when every concern is `pass`, `fail`, or
`skipped`. `aborted` is terminal and requires an explicit new run.

## Selectors and exact resume

`all`, `next`, and a concern slug select work for the current invocation only:

- `all` processes pending concerns in frozen order, subject to isolation.
- `next` processes the first effective pending concern.
- A slug processes only that slug, which must be in the frozen list and
  effectively pending.
- When omitted, use `next`. Never mark unselected concerns `skipped`.

`--run <run-directory>` is the explicit resume form. Require it to name the
timestamped directory containing `run.json`, normalize its recorded target, and
validate all immutable identity against the request. A selected concern that
is already terminal requires a new run; do not overwrite history.

## Exact resume semantics

1. An explicitly selected run directory is resumed only if its contract
   validates, its `status` is `running`, and phase, normalized target, exact
   frozen `profiles`, exact diff base, resolved diff-base commit, current full
   `HEAD` (including `null`), current worktree fingerprint, and current plan
   fingerprint match.
2. Without `--run`, do not silently attach to an old run: create a new run.
   Automatic discovery is status-only; resumption is always explicit.
3. Never resume `completed` or `aborted`; never resume based only on missing
   report files or directory recency.
4. On resume, change any stale `in_progress` or `error` state to `pending`;
   clear that entry's `startedAt`, `completedAt`, `report`, and `error`; then
   update the run's `updatedAt`.
5. Apply the invocation selector to effective pending state: `next`/omitted
   chooses the first in frozen order, a slug chooses only that entry, and `all`
   walks pending entries in frozen order subject to isolation. Preserve
   `pass`, `fail`, and `skipped`; rerunning one requires a new run.
6. If the concern set, profiles, target, diff base, resolved diff-base commit,
   starting commit, worktree fingerprint, or plan fingerprint changed, create a
   new run. Do not mutate the old run's identity to make it resumable.

## Exact code diff scope

For a code run with `--diff <base>`, preserve the exact non-empty user token in
`diffBase`. Pass it to Git as one argument, never through shell evaluation.
Resolve it as a commit with separate arguments equivalent to
`git rev-parse --verify --end-of-options <base>^{commit}` so a leading `-`
cannot become an option. Preserve the exact token in `diffBase` and store the
full resolved SHA in `diffBaseCommit`; do not replace the token with the SHA,
merge base, branch name, or default branch. Gate evaluation resolves the token
again. A missing ref or a SHA different from `diffBaseCommit` is stale and
requires a fresh run; a malformed or nonexistent stored `diffBaseCommit` is a
configuration error.

Build a NUL-delimited set union of paths from these four sources:

```text
git diff --name-only -z --no-ext-diff <base>...HEAD --
git diff --cached --name-only -z --no-ext-diff --
git diff --name-only -z --no-ext-diff --
git ls-files --others --exclude-standard -z --
```

The first source is committed `base...HEAD`; the others are staged, unstaged,
and untracked work. Run from the project root, parse NUL records without
line-splitting, de-duplicate exact project-relative paths, and sort
with the ascending JavaScript code-unit comparator
`a < b ? -1 : a > b ? 1 : 0`. Do not use `git diff <base>`: it can omit or
conflate these layers. Keep deleted paths as candidates and inspect their
deletion diff.

Then retain only paths contained by the normalized run target and matched by
the current concern's `scope`, minus its `exclude`. Match project-relative
forward-slash paths; excludes win. A concern with no retained paths still gets
a report whose Notes records the empty scope. A non-diff run enumerates current
files under the target and applies the same concern filters.

## Tool outcomes

Command exit classification is defined in `tool-outcomes.md`. Load it whenever
inventory, detection, fallback, or resolution commands will run.

## Canonical report contract

Every successful concern review writes exactly one Markdown report:

```markdown
---
schema-version: 2
run: qa/reports/<phase>/<YYYYMMDD-HHMMSS>
phase: code | plan
target: <normalized project-relative path>
concern: <slug>
starting-commit: <full sha or null>
worktree-fingerprint: <sha256:64-lowercase-hex>
plan-fingerprint: <sha256:64-lowercase-hex or null>
concern-fingerprint: <sha256:64-lowercase-hex>
diff-base: <revision or null>
diff-base-commit: <full resolved sha or null>
started-at: <UTC RFC 3339>
completed-at: <UTC RFC 3339>
verdict: PASS | FAIL
findings: <integer>
high: <integer>
medium: <integer>
low: <integer>
tools: ["<tool@version>", "grep fallback"]
---

# QA report: <concern> (<phase>)

## Findings
### [high] <path:line or plan section> — <one-line summary>
Rule broken: <specific concern rule>
Evidence: <short evidence>
Fix: <minimal change; for plan findings start with "Amend the plan:">

## Notes
<scope notes, empty scope, tool downgrades, and false-positive risks>

## Constraints for implementation
<!-- Required for plan reports only: short imperative bullets. -->
```

Counts MUST agree with the findings. Verdict is `FAIL` when any finding meets
or exceeds the concern's `failure-threshold`; otherwise it is `PASS`. A report
with no findings still includes `## Findings` followed by `None.` Plan reports
require `## Constraints for implementation`; code reports omit it. Report
frontmatter repeats immutable run identity so a detached report remains
auditable, but `run.json` remains authoritative for run state.
