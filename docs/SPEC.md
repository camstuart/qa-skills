# qa gate implementation spec

Normative byte-level detail for `scripts/gate.mjs` and its tests. Agents
running QA reviews do not need this file: identity computation is the
gate's job. Read this only when modifying `gate.mjs` or `tests/gate.test.mjs`.
The agent-facing behavioral contract lives in
`skills/qa/references/contracts.md`.

## Exact target normalization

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

## Worktree fingerprint: capture and frame encoding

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

## Concern scope glob rejection rules

Absolute paths, backslashes, empty or `.` / `..` segments, partial `**`, `?`,
character classes, and brace expansion are rejected.

## Code-unit sort

The ascending JavaScript code-unit comparator used to sort strings throughout
the gate: `a < b ? -1 : a > b ? 1 : 0`.
