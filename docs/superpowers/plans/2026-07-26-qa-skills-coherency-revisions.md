# qa-skills Coherency Revisions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the seven approved decisions in `docs/superpowers/specs/2026-07-26-qa-skills-coherency-design.md`: command renames, unprefixed Claude command stubs, session-aware enforcement, contracts split, `all` default selector, fix-verify chaining, and plan-review prompting.

**Architecture:** The package is markdown skills + thin command stubs + a deterministic Node gate (`scripts/gate.mjs`, unchanged) + two enforcement adapters (Claude Code bash hooks, Pi TypeScript extension). Most tasks are coordinated renames/doc moves verified by the existing string-pinning harness tests; two tasks add fingerprint-baseline logic to the adapters only — the gate itself is never modified.

**Tech Stack:** Node >= 18, `node --test` (no test deps), bash, TypeScript (Pi extension, type-checked by eye only — no build step exists).

## Global Constraints

- Node engine floor stays `>=18`; no new dependencies of any kind.
- `scripts/gate.mjs` and `scripts/gate.sh` are NOT modified by any task.
- Run/report schema stays `2`; concern frontmatter unchanged; gate exit codes unchanged (0 green / 2 actionable / 3 configuration).
- Canonical rename table (use these names everywhere, verbatim):
  - `qa-report` → `qa-review-code` (skill mode `review-code`, reference `references/review-code.md`)
  - `qa-review` → `qa-review-plan` (skill mode `review-plan`, reference `references/review-plan.md`)
  - `qa-resolve` → `qa-fix` (skill mode `fix`, reference `references/fix.md`)
  - `qa-init`, `qa-status`, `qa-create-concern` unchanged (modes `init`, `status`, `create-concern`)
- Command spelling: Pi = `/qa-<name>` (files `prompts/qa-<name>.md`); Claude Code = `/qa:<name>` (files `commands/<name>.md`, no `qa-` prefix).
- Omitted selector means `all` (was `next`).
- Package version: bump `0.2.0` → `0.3.0` in the final task. No back-compat aliases.
- Tests: `npm test` runs `node --test`. Full suite takes ~2 minutes; individual files run with `node --test tests/harness.test.mjs`.
- Every doc example that shows a command uses the new names. Grep gate before each commit: `grep -rn 'qa-report\|qa-resolve\|/qa:qa-\|\bresolve mode\|report mode' --include='*.md' --include='*.ts' --include='*.sh' --include='*.json' . --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=docs` must return nothing by the end of Task 9 (the `docs/superpowers/` spec/plan are excluded as historical records).

---

### Task 1: Rename command stubs in both harness directories

**Files:**
- Modify: `tests/harness.test.mjs:18-33` (modes table), `:60-65` (stub test), `:97-120` (pack list)
- Rename+modify: all six files in `commands/` and `prompts/`

**Interfaces:**
- Produces: Claude stubs `commands/{init,review-code,review-plan,fix,status,create-concern}.md`; Pi stubs `prompts/qa-{init,review-code,review-plan,fix,status,create-concern}.md`. Stub body format consumed by nothing else, but Task 9's README documents these exact spellings.

- [ ] **Step 1: Update the harness test table to the new expectations**

In `tests/harness.test.mjs`, replace the `modes` table (lines 18–33) with a table that carries the Pi name, Claude file base name, mode, and hint. Note the hint change: `[concern|next|all]` stays, but this task does not touch selector docs (Task 5 does).

```js
const modes = [
  ["qa-init", "init", "init", ""],
  [
    "qa-review-code",
    "review-code",
    "review-code",
    "<directory> [concern|next|all] [--profile <names>] [--diff <base>] [--run <run-directory>]",
  ],
  [
    "qa-review-plan",
    "review-plan",
    "review-plan",
    "<plan-file> [concern|next|all] [--profile <names>] [--run <run-directory>]",
  ],
  ["qa-fix", "fix", "fix", "<run-directory>"],
  ["qa-create-concern", "create-concern", "create-concern", "[topic]"],
  ["qa-status", "status", "status", "[run-directory]"],
];
```

Replace the stub test (lines 60–65) with:

```js
test("Claude and Pi expose six thin QA commands with exact mode forwarding", () => {
  for (const [piName, claudeName, mode, hint] of modes) {
    assertCommand(join("commands", `${claudeName}.md`), mode, hint);
    assertCommand(join("prompts", `${piName}.md`), mode, hint);
    const claude = read(join("commands", `${claudeName}.md`));
    const pi = read(join("prompts", `${piName}.md`));
    assert.match(claude, new RegExp(`sibling.*prompts/${piName}\\.md`));
    assert.match(pi, new RegExp(`sibling.*commands/${claudeName}\\.md`));
  }
  assert.equal(existsSync(join(root, "commands", "qa-init.md")), false);
  assert.equal(existsSync(join(root, "prompts", "qa-report.md")), false);
});
```

In the npm-pack test (line ~105), change `"commands/qa-init.md"` to `"commands/init.md"` and `"prompts/qa-init.md"` stays `"prompts/qa-init.md"`.

- [ ] **Step 2: Run the harness tests to verify they fail**

Run: `node --test tests/harness.test.mjs`
Expected: FAIL — `assertCommand` cannot read `commands/init.md` (ENOENT).

- [ ] **Step 3: Rename and rewrite the stubs**

```bash
cd /Users/cam/dev/qa-skills
git mv commands/qa-init.md commands/init.md
git mv commands/qa-report.md commands/review-code.md
git mv commands/qa-review.md commands/review-plan.md
git mv commands/qa-resolve.md commands/fix.md
git mv commands/qa-status.md commands/status.md
git mv commands/qa-create-concern.md commands/create-concern.md
git mv prompts/qa-report.md prompts/qa-review-code.md
git mv prompts/qa-review.md prompts/qa-review-plan.md
git mv prompts/qa-resolve.md prompts/qa-fix.md
```

Write each stub pair with identical bodies (frontmatter + one forwarding line + one sync comment). Exact content for `commands/review-code.md`:

```markdown
---
description: Review code against project QA concerns
argument-hint: "<directory> [concern|next|all] [--profile <names>] [--diff <base>] [--run <run-directory>]"
---
Use the packaged qa skill in review-code mode. Forward these arguments unchanged: $ARGUMENTS
<!-- Keep in sync with sibling stub prompts/qa-review-code.md -->
```

`prompts/qa-review-code.md` is identical except its comment reads `<!-- Keep in sync with sibling stub commands/review-code.md -->`. Apply the same pattern to all six pairs:

| Pair | description | mode word | argument-hint |
|---|---|---|---|
| `init` / `qa-init` | Initialize project-specific QA concerns and gate files | init | (none) |
| `review-code` / `qa-review-code` | Review code against project QA concerns | review-code | as above |
| `review-plan` / `qa-review-plan` | Review a plan against project QA concerns | review-plan | `"<plan-file> [concern|next|all] [--profile <names>] [--run <run-directory>]"` |
| `fix` / `qa-fix` | Fix findings from a completed QA run | fix | `"<run-directory>"` |
| `status` / `qa-status` | Inspect QA run status and recovery | status | `"[run-directory]"` |
| `create-concern` / `qa-create-concern` | Create or refine a project QA concern | create-concern | `"[topic]"` |

- [ ] **Step 4: Run the harness stub and pack tests to verify they pass**

Run: `node --test tests/harness.test.mjs`
Expected: the stub test and pack test PASS. The README test and Pi-extension test still FAIL (they pin `/qa:qa-report` and `qa-report` — fixed in Tasks 8 and 9). Confirm the only failures are `README documents activation…` and `Pi extension uses current lifecycle…`.

- [ ] **Step 5: Commit**

```bash
git add -A commands prompts tests/harness.test.mjs
git commit -m "feat: rename command stubs (review-code/review-plan/fix, unprefixed Claude names)"
```

---

### Task 2: Rename skill mode references and update SKILL.md routing

**Files:**
- Rename: `skills/qa/references/report.md` → `review-code.md`, `review.md` → `review-plan.md`, `resolve.md` → `fix.md`
- Modify: `skills/qa/SKILL.md`, `skills/qa/references/status.md`, `skills/qa/references/example-run.md`, `skills/qa/references/create-concern.md`, `skills/qa/references/contracts.md` (name sweep only)

**Interfaces:**
- Produces: reference filenames `references/review-code.md`, `references/review-plan.md`, `references/fix.md` (consumed by SKILL.md routing and Tasks 5–7); user-facing command tokens `qa-review-code`, `qa-review-plan`, `qa-fix` in all resume/recovery command examples.

- [ ] **Step 1: Rename the reference files**

```bash
git mv skills/qa/references/report.md skills/qa/references/review-code.md
git mv skills/qa/references/review.md skills/qa/references/review-plan.md
git mv skills/qa/references/resolve.md skills/qa/references/fix.md
```

- [ ] **Step 2: Update SKILL.md**

In `skills/qa/SKILL.md`:
- Frontmatter `description`: replace the trailing command list with `including qa-init, qa-review-code, qa-review-plan, qa-status, qa-fix, and qa-create-concern requests.`
- Routing table rows (keep Load columns, swap names/files):
  - `qa-report …` row → `` `qa-review-code <directory> [concern|next|all] [--profile <names>] [--diff <base>] [--run <run-directory>]` `` with Load `references/review-code.md, references/contracts.md, references/tool-outcomes.md`
  - `qa-review …` row → `` `qa-review-plan <plan-file> [concern|next|all] [--profile <names>] [--run <run-directory>]` `` with Load `references/review-plan.md, …`
  - `qa-resolve <run-directory>` row → `` `qa-fix <run-directory>` `` with Load `references/fix.md, …`
- Isolation-contract sentence "give the exact `qa-report` or `qa-review` command" → "give the exact `qa-review-code` or `qa-review-plan` command".

- [ ] **Step 3: Sweep remaining references for old command tokens**

In `references/status.md`: recovery commands become `qa-review-code <target> next …`, `qa-review-plan <target> next …`, `qa-fix <run-directory>`, and "a new `qa-report`/`qa-review` command" → "a new `qa-review-code`/`qa-review-plan` command".
In `references/review-code.md` and `references/review-plan.md`: the embedded resume-command blocks (`qa-report …` / `qa-review …`) become `qa-review-code …` / `qa-review-plan …`; the review-code title line `# Report mode: code` → `# Review-code mode`; review-plan title `# Review mode: plan` → `# Review-plan mode`; fix.md title `# Resolve mode` → `# Fix mode`.
In `references/example-run.md`: every `qa-report` → `qa-review-code`, `qa-status` unchanged, `qa-resolve` → `qa-fix`.
In `references/create-concern.md`: calibration command `qa-report <target> <slug>` → `qa-review-code <target> <slug>`.
In `references/contracts.md`: any `qa-report`/`qa-review`/`qa-resolve` token → new names (identity/semantics text untouched).
In `references/pressure-scenarios.md`: `qa-report apps/web all --profile web` → `qa-review-code apps/web all --profile web` (both occurrences).

Verify: `grep -rn 'qa-report\|qa-resolve' skills/` returns nothing, and `grep -rln '\bqa-review\b' skills/` returns nothing (the bare old name; `qa-review-code`/`qa-review-plan` are fine).

- [ ] **Step 4: Run harness tests**

Run: `node --test tests/harness.test.mjs`
Expected: same two known failures as Task 1 Step 4 (README, Pi extension); all others PASS — in particular `QA skill router…` still passes because `references/example-run.md` and template names are unchanged.

- [ ] **Step 5: Commit**

```bash
git add -A skills
git commit -m "feat: rename skill modes to review-code/review-plan/fix"
```

---

### Task 3: Split contracts.md into agent contract + docs/SPEC.md

**Files:**
- Create: `docs/SPEC.md`
- Modify: `skills/qa/references/contracts.md`

**Interfaces:**
- Produces: `docs/SPEC.md` holding gate-implementation detail; slimmed `references/contracts.md` that Tasks 5–7 edit further. Section names listed below are the exact split.

- [ ] **Step 1: Create docs/SPEC.md with the moved implementation sections**

Create `docs/SPEC.md` starting with:

```markdown
# qa gate implementation spec

Normative byte-level detail for `scripts/gate.mjs` and its tests. Agents
running QA reviews do not need this file: identity computation is the
gate's job. Read this only when modifying `gate.mjs` or `tests/gate.test.mjs`.
The agent-facing behavioral contract lives in
`skills/qa/references/contracts.md`.
```

Then MOVE (cut verbatim from `contracts.md`, paste here) these blocks:
1. The full **Exact target normalization** section (steps 1–5 plus the trailing two paragraphs about `src`/`./src`/symlinks).
2. From **Exact worktree fingerprint**: everything after its first paragraph — the git command list, untracked-path capture rules, and the frame-encoding paragraph ("Hash deterministic frames … prefix the lowercase SHA-256 digest with `sha256:`.").
3. From **Concern scope globs**: the rejection-detail sentence ("Absolute paths, backslashes, empty or `.` / `..` segments, partial `**`, `?`, character classes, and brace expansion are rejected.") — leave behind the glob semantics sentences (`*` one segment, `**` zero or more, excludes win).
4. From the `profiles` field rule and selection sections: the comparator definition `a < b ? -1 : a > b ? 1 : 0` wherever it appears — replace each occurrence in `contracts.md` with "code-unit sort (see `docs/SPEC.md`)".

- [ ] **Step 2: Stitch contracts.md back together**

Where each block was removed, leave one connective sentence:
- After the worktree-fingerprint first paragraph add: "The exact git capture and frame-encoding algorithm is implemented by `gate.mjs` and specified in `docs/SPEC.md`; agents never compute fingerprints by hand — always call `./qa/gate.sh fingerprint .`."
- Replace the target-normalization section body with: "### Target normalization — `run-create` and the fingerprint commands normalize targets (realpath containment, `.`-relative, forward slashes; `src`, `./src`, and `src/` are the same target; symlinks resolving outside the project are rejected). The algorithm is specified in `docs/SPEC.md`. Pass user input through unchanged and use the helper's persisted result."

Everything else in `contracts.md` stays: run.json shape and field rules, profiles/selection, resolve-active-profiles, selectors and resume semantics, diff path-union recipe, helper command forms, tool-outcomes pointer, report contract.

- [ ] **Step 3: Verify the split**

Run: `grep -n 'big-endian\|lstat\|porcelain' skills/qa/references/contracts.md`
Expected: no output.
Run: `grep -c '' skills/qa/references/contracts.md`
Expected: roughly half the original 460 lines (sanity check, not exact).
Run: `node --test tests/gate.test.mjs`
Expected: PASS (gate behavior untouched; ~90 tests, ~100s).

- [ ] **Step 4: Commit**

```bash
git add docs/SPEC.md skills/qa/references/contracts.md
git commit -m "docs: split gate implementation spec out of agent-facing contracts"
```

---

### Task 4: Session-aware Claude Code enforcement

**Files:**
- Create: `adapters/claude-code-session-start.sh`
- Modify: `adapters/claude-code-stop-hook.sh`, `hooks/hooks.json`
- Test: `tests/harness.test.mjs`

**Interfaces:**
- Consumes: `./qa/gate.sh fingerprint .` (existing gate command; stdout `sha256:<64hex>`, exit 0).
- Produces: baseline file `${TMPDIR:-/tmp}/qa-gate-baseline-<session_id>`; Stop hook exits 0 without gating when the recomputed fingerprint equals the baseline.

- [ ] **Step 1: Write the failing tests**

Add to `tests/harness.test.mjs`. Extend `runClaudeHook` so callers can pass extra env and a fingerprint output for the fake gate:

```js
function runClaudeHook(t, { input, project, gateStatus = 0, gateStderr = "", fingerprint = null, env: extraEnv = {} }) {
  const env = { ...process.env, ...extraEnv };
  if (project !== undefined) {
    env.CLAUDE_PROJECT_DIR = project;
    if (gateStatus !== null) {
      mkdirSync(join(project, "qa"), { recursive: true });
      const gate = join(project, "qa", "gate.sh");
      const fpCase = fingerprint === null
        ? ""
        : `if [ "$1" = "fingerprint" ]; then printf '%s' '${fingerprint}'; exit 0; fi\n`;
      writeFileSync(
        gate,
        `#!/bin/bash\n${fpCase}cat >&2 <<'EOF'\n${gateStderr}EOF\nexit ${gateStatus}\n`,
      );
      chmodSync(gate, 0o755);
    }
  } else {
    delete env.CLAUDE_PROJECT_DIR;
  }
  const result = spawnSync(
    "/bin/bash",
    [join(root, "adapters", "claude-code-stop-hook.sh")],
    { encoding: "utf8", env, input },
  );
  assert.equal(result.signal, null, result.error?.message);
  return result;
}
```

New tests (the fake gate exits 2 so "the gate ran" is observable as exit 2):

```js
const FP = "sha256:" + "a".repeat(64);

test("SessionStart adapter records a baseline and never blocks", (t) => {
  const project = mkdtempSync(join(tmpdir(), "qa-baseline-"));
  const tmp = mkdtempSync(join(tmpdir(), "qa-tmpdir-"));
  t.after(() => { rmSync(project, { recursive: true, force: true }); rmSync(tmp, { recursive: true, force: true }); });
  mkdirSync(join(project, "qa"), { recursive: true });
  writeFileSync(join(project, "qa", "gate.sh"),
    `#!/bin/bash\nif [ "$1" = "fingerprint" ]; then printf '%s' '${FP}'; exit 0; fi\nexit 2\n`);
  chmodSync(join(project, "qa", "gate.sh"), 0o755);

  const result = spawnSync("/bin/bash",
    [join(root, "adapters", "claude-code-session-start.sh")],
    { encoding: "utf8", input: '{"session_id":"sess-1"}\n',
      env: { ...process.env, CLAUDE_PROJECT_DIR: project, TMPDIR: tmp } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(tmp, "qa-gate-baseline-sess-1"), "utf8"), FP);

  // No gate.sh in project → still exit 0, no baseline written
  const bare = mkdtempSync(join(tmpdir(), "qa-baseline-bare-"));
  t.after(() => rmSync(bare, { recursive: true, force: true }));
  const noop = spawnSync("/bin/bash",
    [join(root, "adapters", "claude-code-session-start.sh")],
    { encoding: "utf8", input: '{"session_id":"sess-2"}\n',
      env: { ...process.env, CLAUDE_PROJECT_DIR: bare, TMPDIR: tmp } });
  assert.equal(noop.status, 0);
  assert.equal(existsSync(join(tmp, "qa-gate-baseline-sess-2")), false);
});

test("Stop hook skips the gate when the session changed nothing", (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "qa-tmpdir-"));
  const project = mkdtempSync(join(tmpdir(), "qa-skip-"));
  t.after(() => { rmSync(project, { recursive: true, force: true }); rmSync(tmp, { recursive: true, force: true }); });
  writeFileSync(join(tmp, "qa-gate-baseline-sess-1"), FP);
  const unchanged = runClaudeHook(t, {
    input: '{"stop_hook_active":false,"session_id":"sess-1"}\n',
    project, gateStatus: 2, gateStderr: "actionable\n", fingerprint: FP,
    env: { TMPDIR: tmp },
  });
  assert.equal(unchanged.status, 0, unchanged.stderr);
});

test("Stop hook runs the gate on changed fingerprint or missing baseline", (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "qa-tmpdir-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  writeFileSync(join(tmp, "qa-gate-baseline-sess-1"), "sha256:" + "b".repeat(64));

  for (const [name, sessionField] of [
    ["changed", ',"session_id":"sess-1"'],   // baseline differs from FP
    ["missing", ',"session_id":"sess-none"'], // no baseline file
    ["absent", ""],                            // no session_id at all
  ]) {
    const project = mkdtempSync(join(tmpdir(), `qa-gate-${name}-`));
    t.after(() => rmSync(project, { recursive: true, force: true }));
    const result = runClaudeHook(t, {
      input: `{"stop_hook_active":false${sessionField}}\n`,
      project, gateStatus: 2, gateStderr: "actionable\n", fingerprint: FP,
      env: { TMPDIR: tmp },
    });
    assert.equal(result.status, 2, `${name}: gate must run (fail open)`);
    assert.equal(result.stderr, "actionable\n");
  }
});
```

Also update the manifest test `Claude hook manifest invokes the bundled adapter through plugin root` to additionally assert:

```js
const start = hooks.hooks.SessionStart[0].hooks[0];
assert.equal(start.type, "command");
assert.match(start.command, /\$\{CLAUDE_PLUGIN_ROOT\}\/adapters\/claude-code-session-start\.sh/);
```

The existing stop-hook body assertion `/exec bash qa\/gate\.sh code$/m` stays unchanged — the rewritten hook in Step 4 still ends with that exact line.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/harness.test.mjs`
Expected: the three new tests FAIL (session-start adapter missing; Stop hook ignores baselines); manifest test FAILS on missing SessionStart.

- [ ] **Step 3: Write the SessionStart adapter**

Create `adapters/claude-code-session-start.sh` (make executable):

```bash
#!/bin/bash
# Records a per-session gate fingerprint baseline. Never blocks session start:
# every failure path exits 0 and the Stop hook fails open to a full gate run.

input=$(cat) || exit 0
[ -n "${CLAUDE_PROJECT_DIR:-}" ] || exit 0
[ -f "$CLAUDE_PROJECT_DIR/qa/gate.sh" ] || exit 0
command -v node >/dev/null 2>&1 || exit 0

session_id=$(
  printf '%s' "$input" | node -e '
    const fs = require("node:fs");
    try {
      const value = JSON.parse(fs.readFileSync(0, "utf8"));
      const id = value.session_id;
      if (typeof id === "string" && /^[A-Za-z0-9._-]+$/.test(id)) {
        process.stdout.write(id);
      }
    } catch {}
  '
)
[ -n "$session_id" ] || exit 0

cd "$CLAUDE_PROJECT_DIR" || exit 0
fingerprint=$(bash qa/gate.sh fingerprint . 2>/dev/null) || exit 0
printf '%s' "$fingerprint" > "${TMPDIR:-/tmp}/qa-gate-baseline-$session_id"
exit 0
```

```bash
chmod +x adapters/claude-code-session-start.sh
```

- [ ] **Step 4: Extend the Stop hook with the baseline compare**

Rewrite `adapters/claude-code-stop-hook.sh` — the JSON parse now also extracts `session_id`, and the baseline compare sits between the `gate.sh` existence check and the gate exec:

```bash
#!/bin/bash

input=$(cat) || {
  echo "QA hook configuration error: could not read Stop hook input." >&2
  exit 3
}

if ! command -v node >/dev/null 2>&1; then
  echo "QA hook configuration error: Node.js is required to parse Stop hook input." >&2
  exit 3
fi

parsed=$(
  printf '%s' "$input" | node -e '
    const fs = require("node:fs");
    try {
      const value = JSON.parse(fs.readFileSync(0, "utf8"));
      if (typeof value.stop_hook_active !== "boolean") {
        throw new Error("stop_hook_active must be a boolean");
      }
      const id = value.session_id;
      const sessionId =
        typeof id === "string" && /^[A-Za-z0-9._-]+$/.test(id) ? id : "";
      process.stdout.write(`${value.stop_hook_active ? "true" : "false"} ${sessionId}`);
    } catch (error) {
      console.error(`QA hook configuration error: invalid Stop hook JSON: ${error.message}`);
      process.exit(3);
    }
  '
)
parse_status=$?
if [ "$parse_status" -ne 0 ]; then
  exit "$parse_status"
fi
active=${parsed%% *}
session_id=${parsed#* }

if [ "$active" = "true" ]; then
  exit 0
fi

if [ -z "${CLAUDE_PROJECT_DIR:-}" ]; then
  echo "QA hook configuration error: CLAUDE_PROJECT_DIR is not set." >&2
  exit 3
fi

if [ ! -f "$CLAUDE_PROJECT_DIR/qa/gate.sh" ]; then
  exit 0
fi

if ! cd "$CLAUDE_PROJECT_DIR"; then
  echo "QA hook configuration error: cannot enter CLAUDE_PROJECT_DIR." >&2
  exit 3
fi

# Session-aware skip: if this session's baseline fingerprint still matches,
# the session changed nothing — do not demand a QA run for it. Any failure
# here falls through to the full gate (fail open).
if [ -n "$session_id" ]; then
  baseline_file="${TMPDIR:-/tmp}/qa-gate-baseline-$session_id"
  if [ -r "$baseline_file" ]; then
    baseline=$(cat "$baseline_file")
    current=$(bash qa/gate.sh fingerprint . 2>/dev/null)
    if [ -n "$baseline" ] && [ "$current" = "$baseline" ]; then
      exit 0
    fi
  fi
fi

# Hooks enforce only the code phase; plan gating is manual/CI (see README).
exec bash qa/gate.sh code
```

- [ ] **Step 5: Register the SessionStart hook**

Rewrite `hooks/hooks.json`:

```json
{
  "description": "Record a session QA baseline at start and run the project QA gate when Claude Code stops",
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "\"${CLAUDE_PLUGIN_ROOT}/adapters/claude-code-session-start.sh\""
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "\"${CLAUDE_PLUGIN_ROOT}/adapters/claude-code-stop-hook.sh\""
          }
        ]
      }
    ]
  }
}
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `node --test tests/harness.test.mjs`
Expected: all Claude hook tests PASS, including the pre-existing green/red/config-preservation and malformed-input tests (unchanged behavior when no baseline exists). Remaining known failures: README test, Pi extension test.

- [ ] **Step 7: Commit**

```bash
git add adapters hooks tests/harness.test.mjs
git commit -m "feat: session-aware Stop gating via SessionStart fingerprint baseline"
```

---

### Task 5: Default selector `all` + fix-verify chaining + plan prompting (doc semantics)

These three spec items are pure reference-doc edits with a shared review cycle, so they land as one task.

**Files:**
- Modify: `skills/qa/references/contracts.md`, `skills/qa/references/review-code.md`, `skills/qa/references/review-plan.md`, `skills/qa/references/fix.md`, `skills/qa/references/init.md`, `skills/qa/references/example-run.md`, `skills/qa/SKILL.md`

**Interfaces:**
- Produces: omitted-selector-means-`all` semantics; `qa-fix` verify-offer step; two plan-prompt lines. Task 6 (Pi) and Task 9 (README) restate these behaviors.

- [ ] **Step 1: Change selector semantics in contracts.md**

In the **Selectors and exact resume** section, replace `When omitted, use `next`.` with:

```markdown
- When omitted, use `all`: review every pending concern, subject to the
  isolation contract. Without fresh isolation this degrades to exactly the
  `next` behavior — one concern, persist, hand back the resume command.
```

In **Exact resume semantics** item 5, replace "`next`/omitted chooses the first in frozen order" with "`next` chooses the first in frozen order, omitted behaves as `all`".

- [ ] **Step 2: Update both review references for the new default**

In `references/review-code.md` Select-work bullet: replace "No selector and `next` process the first effective pending concern." with "`next` processes the first effective pending concern; an omitted selector behaves as `all`."
In `references/review-plan.md`: replace "omitted or `next` processes the first effective pending concern" with "`next` processes the first effective pending concern (an omitted selector behaves as `all`)".
In `skills/qa/SKILL.md` Invariants, no change needed (isolation contract already covers degradation), but verify the routing table hints still read `[concern|next|all]`.

- [ ] **Step 3: Add the verify-offer to fix.md**

In `references/fix.md`, append after step 7 ("Finish that concern before opening the next failing report."):

```markdown
8. After the last failing concern is resolved, offer — with one explicit user
   confirmation, never automatically — to start the verification run using the
   historical run's exact recorded target, frozen profiles, and diff base:
   `qa-review-code <target> [--profile <exact-profiles>] [--diff <exact-diff-base>]`
   (or `qa-review-plan <target> [--profile <exact-profiles>]` for a plan run).
   Verification is always a new full run; a partial or single-concern run
   cannot satisfy the gate.
```

And in `references/example-run.md` section 4, after the existing "start a **new** `qa-review-code` for verification" sentence, add: "`qa-fix` offers this verification run itself when the last failure is resolved — accept it or run the command above."

- [ ] **Step 4: Add the two plan-review prompts**

In `references/init.md`, in the Install section item 5 (handoff/enforcement list), append:

```markdown
   When any installed concern declares the plan phase, add one handoff line:
   plan concerns are checked only when the user runs `qa-review-plan <spec>`
   before implementing, or `./qa/gate.sh plan` manually — no hook enforces
   them.
```

In `references/review-code.md`, add to the run-creation section (after the `run-create` block):

```markdown
When the project defines plan-phase concerns and `qa/reports/plan/` contains
no completed run, include one non-blocking line in the final summary: "This
project defines plan-phase concerns and no plan review is recorded; if this
work followed a spec, run `qa-review-plan <spec>`." Never block or gate on it.
```

- [ ] **Step 5: Run gate tests as a regression guard and commit**

Run: `node --test tests/gate.test.mjs`
Expected: PASS (docs only; the gate never parses these files).

```bash
git add skills
git commit -m "feat: all default selector, qa-fix verify offer, plan-review prompts"
```

---

### Task 6: Pi extension — change-aware gating and renamed nudge

**Files:**
- Modify: `extensions/qa-gate.ts`
- Test: `tests/harness.test.mjs` (Pi extension test)

**Interfaces:**
- Consumes: `./qa/gate.sh fingerprint .` stdout as the change signal.
- Produces: extension skips the gate when the fingerprint is unchanged since the last gate run; nudge text names `/qa-review-code`.

Spec note: the design says "capture at extension init", but `ExtensionAPI` exposes no cwd until an event fires. Faithful approximation: the first `agent_settled` always runs the gate (fail open); later settles skip only when the fingerprint is unchanged since the previous gate run. This preserves the relief (no repeated gating/nudging while nothing changes) without inventing lifecycle APIs.

- [ ] **Step 1: Update the failing test**

Rewrite the `Pi extension uses current lifecycle and separates actionable failures` test assertions to:

```js
test("Pi extension gates only on change and separates actionable failures", () => {
  const source = read("extensions/qa-gate.ts");
  assert.match(
    source,
    /import type \{ ExtensionAPI \} from "@earendil-works\/pi-coding-agent"/,
  );
  assert.doesNotMatch(source, /@mariozechner|VERIFY/);
  assert.match(source, /pi\.on\("agent_settled"/);
  assert.match(source, /join\(ctx\.cwd,\s*"qa",\s*"gate\.sh"\)/);
  assert.match(source, /existsSync\(gate\)/);
  assert.match(source, /\[gate, "fingerprint", "\."\]/);
  assert.match(source, /fingerprint !== null && fingerprint === lastFingerprint/);
  assert.match(source, /\[gate, "code"\]/);
  assert.match(source, /status === 0/);
  assert.match(source, /status === 2/);
  assert.match(source, /MAX_NUDGES\s*=\s*2/);
  assert.match(source, /nudges\s*>=\s*MAX_NUDGES/);
  assert.match(source, /if \(result\.status === 0\) \{\s*nudges = 0;/);
  assert.ok(
    source.indexOf('[gate, "code"]') < source.indexOf("nudges >= MAX_NUDGES"),
    "the gate must still run after the reminder cap",
  );
  assert.match(source, /qa-review-code/);
  assert.doesNotMatch(source, /qa-report/);
  assert.match(source, /deliverAs:\s*"followUp"/);
  assert.match(source, /ctx\.ui\.notify\(\s*`[\s\S]*?`,\s*"error",?\s*\)/);
});
```

Run: `node --test tests/harness.test.mjs`
Expected: this test FAILS (no fingerprint logic, old nudge text).

- [ ] **Step 2: Rewrite the extension**

Replace `extensions/qa-gate.ts` with:

```ts
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const MAX_NUDGES = 2;

export default function qaGate(pi: ExtensionAPI) {
  let nudges = 0;
  let lastFingerprint: string | null = null;

  pi.on("agent_settled", async (_event, ctx) => {
    const gate = join(ctx.cwd, "qa", "gate.sh");
    if (!existsSync(gate)) return;

    // Change-aware skip: unchanged fingerprint since the last gate run means
    // nothing to re-review. A failed fingerprint fails open into the gate.
    const probe = spawnSync("bash", [gate, "fingerprint", "."], {
      cwd: ctx.cwd,
      encoding: "utf8",
    });
    const fingerprint = probe.status === 0 ? probe.stdout.trim() : null;
    if (fingerprint !== null && fingerprint === lastFingerprint) return;

    const result = spawnSync("bash", [gate, "code"], {
      cwd: ctx.cwd,
      encoding: "utf8",
    });
    lastFingerprint = fingerprint;
    const detail =
      result.stderr.trim() ||
      result.stdout.trim() ||
      result.error?.message ||
      "The QA gate failed without diagnostic output.";

    if (result.status === 0) {
      nudges = 0;
      return;
    }

    if (result.status === 2) {
      if (nudges >= MAX_NUDGES) return;
      nudges += 1;
      pi.sendUserMessage(
        `The QA gate is actionable; do not finish yet.\n\n${detail}\n\nUse /qa-review-code to complete the code gate items.`,
        { deliverAs: "followUp" },
      );
      return;
    }

    ctx.ui.notify(
      `QA gate configuration error (exit ${result.status ?? "unknown"}): ${detail}`,
      "error",
    );
  });
}
```

- [ ] **Step 3: Run tests to verify the Pi test passes**

Run: `node --test tests/harness.test.mjs`
Expected: Pi extension test PASSES. Sole remaining failure: the README test.

- [ ] **Step 4: Commit**

```bash
git add extensions tests/harness.test.mjs
git commit -m "feat: Pi extension gates only when the project fingerprint changed"
```

---

### Task 7: README rewrite, version bump, full-suite verification

**Files:**
- Modify: `README.md`, `package.json`, `tests/harness.test.mjs` (README test)

**Interfaces:**
- Consumes: every behavior/name produced by Tasks 1–6.

- [ ] **Step 1: Update the README test expectations**

Replace the README test with:

```js
test("README documents activation and exact provider command spelling", () => {
  const readme = read("README.md");
  assert.match(readme, /Installing the package is inert until `qa-init`/);
  assert.match(readme, /Claude Code's\s+Stop hook blocks completion/);
  assert.match(readme, /session that changed nothing|changed the project/);
  assert.match(readme, /delete `qa\/gate\.sh`/);
  assert.match(readme, /\/qa:review-code/);
  assert.match(readme, /\/qa-review-code/);
  assert.doesNotMatch(readme, /qa-report|qa-resolve|\/qa:qa-/);
  assert.match(readme, /failure-threshold/);
});
```

Run: `node --test tests/harness.test.mjs` — README test FAILS.

- [ ] **Step 2: Rewrite the README's affected sections**

Apply these edits (surrounding prose stays unless named):

1. **Global name sweep:** every `qa-report` → `qa-review-code`, `qa-review` → `qa-review-plan`, `qa-resolve` → `qa-fix`, every `/qa:qa-…` → `/qa:…`. The "Works with" bullet becomes: "Claude Code (plugin commands are namespaced without the `qa-` prefix, for example `/qa:review-code`)" and "Pi (prompt commands are `/qa-review-code`, `/qa-review-plan`, and so on)".
2. **Quick start**, replace steps 3–5 and the note above them with:

```markdown
Examples use Pi command spelling. In Claude Code, drop the `qa-` prefix and
use the plugin namespace (`/qa-review-code` becomes `/qa:review-code`).
`qa-init` asks you to approve profiles and starter concerns, then activates
the Stop gate.

1. In the target repo: `/qa-init`
2. Review the generated `qa/profiles.json` and `qa/concerns/*.md`
3. Review the whole current change set — one report per concern, each in a
   fresh context:

```text
/qa-review-code .
```

4. If the run is interrupted, the command hands back the exact resume
   command (also available from `/qa-status`); run it until the run
   completes.
5. Fix failures with `/qa-fix qa/reports/code/<DATETIME>`; when the last
   failure is fixed it offers the verification run (always a new full run).
```

3. **Selector table:** first row becomes `| omitted or `all` | Review every pending concern, using fresh isolated contexts when available |` and add row `| `next` | Review only the next pending concern |`.
4. **Enforcement section**, replace the "project-level invariant" paragraph with:

```markdown
The gate is a project-level invariant with a session-aware valve: a
SessionStart hook records the project fingerprint, and the Stop hook skips
the gate when a session that changed nothing stops. Any session that changed
the project owes a fresh, green code run before it stops. Every run
fingerprints the project root, so changes outside a focused target make it
stale. This is deliberately strict; if it is too strict for a repo,
deactivate it: delete `qa/gate.sh` and `qa/gate.mjs` (or the whole `qa/`
directory). Without `qa/gate.sh` the installed package is inert again.
```

   Delete the now-duplicated deactivation paragraph below it. Update the Pi bullet: "Pi re-checks only when the project fingerprint changes and sends at most two consecutive follow-up reminders, resetting when the gate becomes green."
5. **Commands table:** rename rows (`qa-review-code <dir>` code review; `qa-review-plan <plan>` plan review; `qa-fix <run>` fix findings). Below the table: "Claude Code invokes these as `/qa:review-code`, `/qa:review-plan`, `/qa:fix`, and so on. Pi uses `/qa-review-code`, `/qa-review-plan`, `/qa-fix`."
6. **Create-concern section:** calibration command becomes `/qa-review-code workers durable-objects --profile workers`.

- [ ] **Step 3: Bump the version**

In `package.json`: `"version": "0.2.0"` → `"version": "0.3.0"`.

- [ ] **Step 4: Full-suite verification**

Run: `npm test`
Expected: all tests PASS (117 originally; now more with Task 4's additions).
Run the stale-name grep gate from Global Constraints; expected: no output.

- [ ] **Step 5: Commit**

```bash
git add README.md package.json tests/harness.test.mjs
git commit -m "docs: README for renamed commands and session-aware gate; v0.3.0"
```
