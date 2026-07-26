import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  mkdtempSync,
  mkdirSync,
  renameSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

// Byte-level identity algorithms verified here are specified in docs/SPEC.md.

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const fixtureRoot = join(packageRoot, "tests", "fixtures");
const gateScript = join(packageRoot, "scripts", "gate.sh");
const runTemplate = readFileSync(
  join(fixtureRoot, "run.json.template"),
  "utf8",
);
const reportTemplate = readFileSync(
  join(fixtureRoot, "report.md.template"),
  "utf8",
);
const createdAt = "2026-07-19T07:00:00.000Z";
const completedAt = "2026-07-19T07:05:00.000Z";
const reportMtime = new Date(completedAt);

function addFrame(hash, label, value) {
  const labelBytes = Buffer.from(label);
  const valueBytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const lengths = Buffer.alloc(12);
  lengths.writeUInt32BE(labelBytes.length, 0);
  lengths.writeBigUInt64BE(BigInt(valueBytes.length), 4);
  hash.update(lengths);
  hash.update(labelBytes);
  hash.update(valueBytes);
}

function concernFingerprint(project, concerns) {
  const hash = createHash("sha256");
  for (const concern of concerns) {
    addFrame(hash, "concern-slug", concern);
    addFrame(
      hash,
      "concern-bytes",
      readFileSync(join(project, "qa", "concerns", `${concern}.md`)),
    );
  }
  return `sha256:${hash.digest("hex")}`;
}

function render(template, values) {
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (_, key) => {
    assert.ok(key in values, `Missing fixture template value: ${key}`);
    return values[key];
  });
}

function git(project, ...args) {
  const result = spawnSync("git", args, {
    cwd: project,
    encoding: "utf8",
  });
  assert.equal(
    result.status,
    0,
    `git ${args.join(" ")} failed:\n${result.stderr}`,
  );
  return result.stdout.trim();
}

function createProject(t) {
  const project = mkdtempSync(join(tmpdir(), "qa-gate-test-"));
  t.after(() => rmSync(project, { force: true, recursive: true }));
  cpSync(join(fixtureRoot, "project"), project, { recursive: true });
  git(project, "init", "--quiet");
  git(project, "config", "user.email", "gate-tests@example.invalid");
  git(project, "config", "user.name", "Gate Tests");
  git(project, "add", ".");
  git(project, "commit", "--quiet", "-m", "fixture baseline");
  return { project, sha: git(project, "rev-parse", "HEAD") };
}

function createNonGitProject(t) {
  const project = mkdtempSync(join(tmpdir(), "qa-gate-nongit-test-"));
  t.after(() => rmSync(project, { force: true, recursive: true }));
  cpSync(join(fixtureRoot, "project"), project, { recursive: true });
  return project;
}

function fingerprint(project, target) {
  const result = spawnSync("/bin/bash", [gateScript, "fingerprint", target], {
    cwd: project,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const value = result.stdout.trim();
  assert.match(value, /^sha256:[0-9a-f]{64}$/);
  assert.equal(result.stderr, "");
  return value;
}

function planFingerprint(project, target) {
  const result = spawnSync(
    "/bin/bash",
    [gateScript, "plan-fingerprint", target],
    {
      cwd: project,
      encoding: "utf8",
    },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const value = result.stdout.trim();
  assert.match(value, /^sha256:[0-9a-f]{64}$/);
  assert.equal(result.stderr, "");
  return value;
}

function writeRun(
  project,
  sha,
  {
    phase = "code",
    target = phase === "code" ? "src" : "plans/feature.md",
    diffBase = null,
    timestamp = "20260719-070000",
    mutateRun,
    reportValues = {},
  } = {},
) {
  const relativeRunPath = `qa/reports/${phase}/${timestamp}`;
  const runDirectory = join(project, relativeRunPath);
  mkdirSync(runDirectory, { recursive: true });
  const worktreeFingerprint = fingerprint(project, ".");
  const diffBaseCommit =
    phase === "code" && diffBase !== null
      ? git(
          project,
          "rev-parse",
          "--verify",
          "--end-of-options",
          `${diffBase}^{commit}`,
        )
      : null;
  const planFingerprintValue =
    phase === "plan" ? planFingerprint(project, target) : null;

  const values = {
    PHASE: phase,
    TARGET: target,
    PROFILES_JSON: "[]",
    DIFF_BASE_JSON: JSON.stringify(diffBase),
    DIFF_BASE_COMMIT_JSON: JSON.stringify(diffBaseCommit),
    STARTING_COMMIT: sha,
    WORKTREE_FINGERPRINT: worktreeFingerprint,
    WORKTREE_FINGERPRINT_JSON: JSON.stringify(worktreeFingerprint),
    PLAN_FINGERPRINT: planFingerprintValue ?? "null",
    PLAN_FINGERPRINT_JSON: JSON.stringify(planFingerprintValue),
    CONCERN_FINGERPRINT: `sha256:${"0".repeat(64)}`,
    CREATED_AT: createdAt,
    COMPLETED_AT: completedAt,
  };
  const run = JSON.parse(render(runTemplate, values));
  mutateRun?.(run);
  run.concernFingerprint = concernFingerprint(project, run.concerns);
  writeFileSync(join(runDirectory, "run.json"), `${JSON.stringify(run, null, 2)}\n`);

  for (const concern of ["boundaries", "reuse"]) {
    if (!run.perConcern[concern]?.report) continue;
    const report = render(reportTemplate, {
      ...values,
      ...reportValues,
      RUN_PATH: relativeRunPath,
      CONCERN: concern,
      DIFF_BASE: run.diffBase ?? "null",
      DIFF_BASE_COMMIT: run.diffBaseCommit ?? "null",
      WORKTREE_FINGERPRINT: run.worktreeFingerprint,
      PLAN_FINGERPRINT: run.planFingerprint ?? "null",
      CONCERN_FINGERPRINT: run.concernFingerprint,
      PLAN_CONSTRAINTS:
        phase === "plan"
          ? "\n## Constraints for implementation\n- Reuse the existing helper.\n"
          : "",
    });
    const reportPath = join(runDirectory, run.perConcern[concern].report);
    writeFileSync(reportPath, report);
    utimesSync(reportPath, reportMtime, reportMtime);
  }

  if (phase === "plan") {
    const oldPlanTime = new Date(reportMtime.getTime() - 60_000);
    utimesSync(join(project, target), oldPlanTime, oldPlanTime);
  }

  return runDirectory;
}

function runGate(project, mode, script = gateScript, env = process.env) {
  const result = spawnSync("/bin/bash", [script, mode], {
    cwd: project,
    encoding: "utf8",
    env,
  });
  if (
    result.status === 127 &&
    /gate\.sh: No such file or directory/.test(result.stderr)
  ) {
    assert.fail(`gate.sh is missing at ${gateScript}`);
  }
  assert.notEqual(result.status, null, result.error?.message);
  return result;
}

function runGateCommand(project, ...args) {
  const result = spawnSync("/bin/bash", [gateScript, ...args], {
    cwd: project,
    encoding: "utf8",
  });
  assert.notEqual(result.status, null, result.error?.message);
  return result;
}

function assertGreen(result) {
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

function assertActionable(result, ...patterns) {
  assert.equal(result.status, 2, result.stderr || result.stdout);
  for (const pattern of patterns) {
    assert.match(result.stderr, pattern);
  }
}

function assertConfiguration(result, ...patterns) {
  assert.notEqual(result.status, 0, result.stderr || result.stdout);
  assert.notEqual(result.status, 2, result.stderr || result.stdout);
  for (const pattern of patterns) {
    assert.match(result.stderr, pattern);
  }
}

function updateReport(runDirectory, concern, transform) {
  const path = join(runDirectory, `${concern}.md`);
  writeFileSync(path, transform(readFileSync(path, "utf8")));
  utimesSync(path, reportMtime, reportMtime);
}

test("complete, fresh code run exits 0", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha);

  assertGreen(runGate(project, "code"));
});

test("code gate notices uncommitted changes outside a focused run target", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha);
  mkdirSync(join(project, "workers"));
  writeFileSync(join(project, "workers", "index.js"), "export default {};\n");

  assertActionable(runGate(project, "code"), /project.*fingerprint|stale/i);
});

test("concern frontmatter accepts block-style YAML lists", (t) => {
  const { project } = createProject(t);
  writeFileSync(
    join(project, "qa", "concerns", "boundaries.md"),
    [
      "---",
      "concern: boundaries",
      "tier: standard",
      "phases:",
      "  - plan",
      "  - code",
      "applies:",
      "  - always",
      "scope:",
      '  - "src/**"',
      "exclude: []",
      "languages:",
      "  - js",
      "failure-threshold: high",
      "---",
      "",
      "# Boundaries",
      "",
      "Keep module boundaries explicit.",
      "",
    ].join("\n"),
  );
  git(project, "add", ".");
  git(project, "commit", "--quiet", "-m", "block-style frontmatter");
  writeRun(project, git(project, "rev-parse", "HEAD"));

  assertGreen(runGate(project, "code"));
});

test("a phase no concern declares is green without any run", (t) => {
  const { project } = createProject(t);
  for (const concern of ["boundaries", "reuse"]) {
    const path = join(project, "qa", "concerns", `${concern}.md`);
    writeFileSync(
      path,
      readFileSync(path, "utf8").replace("phases: [plan, code]", "phases: [code]"),
    );
  }
  git(project, "add", ".");
  git(project, "commit", "--quiet", "-m", "code-only concerns");

  const plan = runGate(project, "plan");
  assertGreen(plan);
  assert.match(plan.stdout, /no concern declares the plan phase/);

  writeRun(project, git(project, "rev-parse", "HEAD"));
  assertGreen(runGate(project, "all"));
});

test("fingerprint command prints one stable sha256 identity", (t) => {
  const { project } = createProject(t);
  const first = fingerprint(project, "src");
  const second = fingerprint(project, "./src/");

  assert.equal(second, first);
});

test("fingerprint command tracks non-git project file changes", (t) => {
  const project = createNonGitProject(t);
  const first = runGateCommand(project, "fingerprint", ".");
  assert.equal(first.status, 0, first.stderr);
  writeFileSync(join(project, "src", "index.js"), "export const changed = true;\n");
  const second = runGateCommand(project, "fingerprint", ".");

  assert.equal(second.status, 0, second.stderr);
  assert.match(first.stdout.trim(), /^sha256:[0-9a-f]{64}$/);
  assert.notEqual(second.stdout, first.stdout);
});

test("plan fingerprint command hashes exact normalized target bytes", (t) => {
  const { project } = createProject(t);
  const first = planFingerprint(project, "plans/feature.md");
  const second = planFingerprint(project, "./plans/feature.md");

  assert.equal(second, first);
});

test("concern fingerprint command hashes exact selected concern bytes", (t) => {
  const { project } = createProject(t);
  const first = runGateCommand(
    project,
    "concern-fingerprint",
    '["boundaries","reuse"]',
  );
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout.trim(), /^sha256:[0-9a-f]{64}$/);
  const concernPath = join(project, "qa", "concerns", "boundaries.md");
  writeFileSync(concernPath, `${readFileSync(concernPath, "utf8")}\nchanged\n`);
  const second = runGateCommand(
    project,
    "concern-fingerprint",
    '["boundaries","reuse"]',
  );

  assert.equal(second.status, 0, second.stderr);
  assert.notEqual(second.stdout, first.stdout);
});

test("run-create writes a valid pending run and run-transition starts it", (t) => {
  const { project } = createProject(t);
  const created = runGateCommand(project, "run-create", "code", "src", "[]");
  assert.equal(created.status, 0, created.stderr);
  const relativeRun = created.stdout.trim();
  assert.match(relativeRun, /^qa\/reports\/code\/\d{8}-\d{6}$/);

  const started = runGateCommand(
    project,
    "run-transition",
    relativeRun,
    "boundaries",
    "in_progress",
  );
  assert.equal(started.status, 0, started.stderr);
  const run = JSON.parse(readFileSync(join(project, relativeRun, "run.json"), "utf8"));
  assert.equal(run.perConcern.boundaries.state, "in_progress");
  assert.match(run.perConcern.boundaries.startedAt, /Z$/);

  const finishedAt = new Date(Date.parse(run.timestamps.updatedAt) + 1_000).toISOString();
  writeFileSync(
    join(project, relativeRun, "boundaries.md"),
    render(reportTemplate, {
      RUN_PATH: relativeRun,
      PHASE: "code",
      TARGET: "src",
      CONCERN: "boundaries",
      STARTING_COMMIT: run.startingCommit,
      WORKTREE_FINGERPRINT: run.worktreeFingerprint,
      PLAN_FINGERPRINT: "null",
      CONCERN_FINGERPRINT: run.concernFingerprint,
      DIFF_BASE: "null",
      DIFF_BASE_COMMIT: "null",
      CREATED_AT: run.perConcern.boundaries.startedAt,
      COMPLETED_AT: finishedAt,
      PLAN_CONSTRAINTS: "",
    }),
  );
  const passed = runGateCommand(
    project,
    "run-transition",
    relativeRun,
    "boundaries",
    "pass",
  );
  assert.equal(passed.status, 0, passed.stderr);
  const updated = JSON.parse(readFileSync(join(project, relativeRun, "run.json"), "utf8"));
  assert.equal(updated.perConcern.boundaries.state, "pass");
  assert.equal(updated.perConcern.boundaries.report, "boundaries.md");
});

test("focused run creation rejects uncommitted files outside its target", (t) => {
  const { project } = createProject(t);
  mkdirSync(join(project, "workers"));
  writeFileSync(join(project, "workers", "index.js"), "export default {};\n");

  assertConfiguration(
    runGateCommand(project, "run-create", "code", "src", "[]"),
    /outside.*target|target.*outside/i,
  );
});

test("run-transition refuses to overwrite a concurrently locked run", (t) => {
  const { project } = createProject(t);
  const created = runGateCommand(project, "run-create", "code", "src", "[]");
  assert.equal(created.status, 0, created.stderr);
  const relativeRun = created.stdout.trim();
  writeFileSync(join(project, relativeRun, ".run-transition.lock"), "busy\n");

  assertConfiguration(
    runGateCommand(
      project,
      "run-transition",
      relativeRun,
      "boundaries",
      "in_progress",
    ),
    /transition.*active|retry/i,
  );
  const run = JSON.parse(
    readFileSync(join(project, relativeRun, "run.json"), "utf8"),
  );
  assert.equal(run.perConcern.boundaries.state, "pending");
});

test("non-git runs reject changed concern definitions", (t) => {
  const project = createNonGitProject(t);
  const created = runGateCommand(project, "run-create", "code", "src", "[]");
  assert.equal(created.status, 0, created.stderr);
  const relativeRun = created.stdout.trim();
  const concernPath = join(project, "qa", "concerns", "boundaries.md");
  writeFileSync(
    concernPath,
    `${readFileSync(concernPath, "utf8")}\nThis rule changed after the run started.\n`,
  );
  const runPath = join(project, relativeRun, "run.json");
  const run = JSON.parse(readFileSync(runPath, "utf8"));
  run.worktreeFingerprint = fingerprint(project, ".");
  writeFileSync(runPath, `${JSON.stringify(run, null, 2)}\n`);

  assertConfiguration(
    runGateCommand(
      project,
      "run-transition",
      relativeRun,
      "boundaries",
      "in_progress",
    ),
    /concern.*(changed|stale)/i,
  );
});

for (const [field, replacement, pattern] of [
  ["tier", "tier: quick", /tier/i],
  ["plan-tier", "plan-tier: quick", /plan-tier/i],
  ["scope", 'scope: ["../src/**"]', /scope|glob/i],
  ["exclude", 'exclude: ["src\\\\generated/**"]', /exclude|glob/i],
  ["languages", "languages: []", /languages/i],
]) {
  test(`concern ${field} contract is validated`, (t) => {
    const { project, sha } = createProject(t);
    writeRun(project, sha);
    const concernPath = join(project, "qa", "concerns", "boundaries.md");
    let concern = readFileSync(concernPath, "utf8");
    if (field === "plan-tier") {
      concern = concern.replace("failure-threshold: high", `failure-threshold: high\n${replacement}`);
    } else {
      concern = concern.replace(new RegExp(`^${field}:.*$`, "m"), replacement);
    }
    writeFileSync(concernPath, concern);
    assertConfiguration(runGate(project, "code"), pattern);
  });
}

for (const state of ["staged", "unstaged", "untracked"]) {
  test(`code run created with initial ${state} inputs remains green`, (t) => {
    const { project, sha } = createProject(t);
    if (state === "untracked") {
      writeFileSync(join(project, "src", "initial.js"), "export const initial = true;\n");
    } else {
      writeFileSync(join(project, "src", "index.js"), "export const answer = 43;\n");
      if (state === "staged") git(project, "add", "src/index.js");
    }
    writeRun(project, sha);

    assertGreen(runGate(project, "code"));
  });
}

test("same unstaged status with changed content makes fingerprint stale", (t) => {
  const { project, sha } = createProject(t);
  writeFileSync(join(project, "src", "index.js"), "export const answer = 43;\n");
  writeRun(project, sha);
  writeFileSync(join(project, "src", "index.js"), "export const answer = 44;\n");

  assertActionable(runGate(project, "code"), /fingerprint|stale|changed/i);
});

test("changing index and worktree split makes fingerprint stale", (t) => {
  const { project, sha } = createProject(t);
  writeFileSync(join(project, "src", "index.js"), "export const answer = 43;\n");
  git(project, "add", "src/index.js");
  writeFileSync(join(project, "src", "index.js"), "export const answer = 44;\n");
  writeRun(project, sha);
  git(project, "add", "src/index.js");

  assertActionable(runGate(project, "code"), /fingerprint|stale|changed/i);
});

test("changing untracked file content makes fingerprint stale", (t) => {
  const { project, sha } = createProject(t);
  writeFileSync(join(project, "src", "new.js"), "export const value = 1;\n");
  writeRun(project, sha);
  writeFileSync(join(project, "src", "new.js"), "export const value = 2;\n");

  assertActionable(runGate(project, "code"), /fingerprint|stale|changed/i);
});

test("changing untracked file mode makes fingerprint stale", (t) => {
  const { project, sha } = createProject(t);
  const path = join(project, "src", "new.sh");
  writeFileSync(path, "#!/bin/sh\n");
  chmodSync(path, 0o644);
  writeRun(project, sha);
  chmodSync(path, 0o755);

  assertActionable(runGate(project, "code"), /fingerprint|stale|changed/i);
});

test("untracked symlink target is fingerprinted without following it", (t) => {
  const { project, sha } = createProject(t);
  const external = mkdtempSync(join(tmpdir(), "qa-gate-link-target-"));
  t.after(() => rmSync(external, { force: true, recursive: true }));
  const first = join(external, "first");
  const second = join(external, "second");
  writeFileSync(first, "first\n");
  writeFileSync(second, "second\n");
  const link = join(project, "src", "external-link");
  symlinkSync(first, link);
  writeRun(project, sha);
  rmSync(link);
  symlinkSync(second, link);

  assertActionable(runGate(project, "code"), /fingerprint|stale|changed/i);
});

for (const value of [undefined, "sha256:not-a-valid-fingerprint"]) {
  test(`code run rejects ${value === undefined ? "missing" : "invalid"} fingerprint`, (t) => {
    const { project, sha } = createProject(t);
    writeRun(project, sha, {
      mutateRun(run) {
        if (value === undefined) delete run.worktreeFingerprint;
        else run.worktreeFingerprint = value;
      },
    });

    assertConfiguration(runGate(project, "code"), /worktreeFingerprint|fingerprint/i);
  });
}

for (const value of [undefined, "sha256:not-a-valid-fingerprint"]) {
  test(`Git plan run rejects ${value === undefined ? "missing" : "wrong"} worktree fingerprint`, (t) => {
    const { project, sha } = createProject(t);
    writeRun(project, sha, {
      phase: "plan",
      mutateRun(run) {
        if (value === undefined) delete run.worktreeFingerprint;
        else run.worktreeFingerprint = value;
      },
    });

    assertConfiguration(
      runGate(project, "plan"),
      /worktreeFingerprint|fingerprint/i,
    );
  });
}

test("non-git code run becomes stale after a project change", (t) => {
  const project = createNonGitProject(t);
  writeRun(project, "null", {
    mutateRun(run) {
      run.startingCommit = null;
    },
  });
  mkdirSync(join(project, "workers"));
  writeFileSync(join(project, "workers", "index.js"), "export const changed = true;\n");

  assertActionable(runGate(project, "code"), /fingerprint|stale|changed/i);
});

test("non-git plan run accepts a filesystem fingerprint", (t) => {
  const project = createNonGitProject(t);
  writeRun(project, "null", {
    phase: "plan",
    mutateRun(run) {
      run.startingCommit = null;
    },
  });

  assertGreen(runGate(project, "plan"));
});

test("report worktree fingerprint must match run identity", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha);
  updateReport(runDirectory, "boundaries", (report) =>
    report.replace(
      /^worktree-fingerprint: .+$/m,
      `worktree-fingerprint: sha256:${"f".repeat(64)}`,
    ),
  );

  assertActionable(runGate(project, "code"), /fingerprint|identity/i);
});

test("report concern fingerprint must match run identity", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha);
  updateReport(runDirectory, "boundaries", (report) =>
    report.replace(
      /^concern-fingerprint: .+$/m,
      `concern-fingerprint: sha256:${"f".repeat(64)}`,
    ),
  );

  assertActionable(runGate(project, "code"), /concern-fingerprint|identity/i);
});

test("non-diff code run requires null diffBaseCommit and planFingerprint", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, {
    mutateRun(run) {
      run.diffBaseCommit = sha;
      run.planFingerprint = `sha256:${"a".repeat(64)}`;
    },
  });

  assertConfiguration(
    runGate(project, "code"),
    /diffBaseCommit|planFingerprint|fingerprint/i,
  );
});

for (const value of [undefined, "f".repeat(40)]) {
  test(`diff run rejects ${value === undefined ? "missing" : "wrong"} diffBaseCommit`, (t) => {
    const { project, sha } = createProject(t);
    git(project, "update-ref", "refs/heads/review-base", sha);
    writeRun(project, sha, {
      diffBase: "review-base",
      mutateRun(run) {
        if (value === undefined) delete run.diffBaseCommit;
        else run.diffBaseCommit = value;
      },
    });

    assertConfiguration(runGate(project, "code"), /diffBaseCommit|commit/i);
  });
}

test("unchanged resolved diff ref remains green", (t) => {
  const { project, sha } = createProject(t);
  git(project, "update-ref", "refs/heads/review-base", sha);
  writeRun(project, sha, { diffBase: "review-base" });

  assertGreen(runGate(project, "code"));
});

test("movable diff ref changing after run makes gate stale", (t) => {
  const { project, sha } = createProject(t);
  git(project, "update-ref", "refs/heads/review-base", sha);
  writeRun(project, sha, { diffBase: "review-base" });
  const moved = git(
    project,
    "commit-tree",
    `${sha}^{tree}`,
    "-p",
    sha,
    "-m",
    "moved review base",
  );
  git(project, "update-ref", "refs/heads/review-base", moved);

  assertActionable(runGate(project, "code"), /diff|base|commit|stale/i);
});

test("report diff base commit must match run identity", (t) => {
  const { project, sha } = createProject(t);
  git(project, "update-ref", "refs/heads/review-base", sha);
  const runDirectory = writeRun(project, sha, { diffBase: "review-base" });
  updateReport(runDirectory, "boundaries", (report) =>
    report.replace(
      /^diff-base-commit: .+$/m,
      `diff-base-commit: ${"f".repeat(40)}`,
    ),
  );

  assertActionable(runGate(project, "code"), /diff-base-commit|commit|identity/i);
});

test("incomplete code run exits 2 and names the remaining concern", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, {
    mutateRun(run) {
      run.status = "running";
      run.timestamps.completedAt = null;
      run.perConcern.reuse = {
        state: "pending",
        startedAt: null,
        completedAt: null,
        report: null,
        error: null,
      };
    },
  });

  assertActionable(runGate(project, "code"), /reuse/i, /pending|remaining/i);
});

test("committed code changes after a report make the code gate stale", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha);
  writeFileSync(join(project, "src", "index.js"), "export const answer = 43;\n");
  git(project, "add", "src/index.js");
  git(project, "commit", "--quiet", "-m", "change reviewed code");

  assertActionable(runGate(project, "code"), /stale|commit|changed/i);
});

test("report target scope must exactly match run identity", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, { reportValues: { TARGET: "." } });

  assertActionable(runGate(project, "code"), /target|scope|identity/i);
});

test("report starting commit must exactly match run identity", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, {
    reportValues: { STARTING_COMMIT: "f".repeat(40) },
  });

  assertActionable(runGate(project, "code"), /commit|identity/i);
});

for (const state of ["staged", "unstaged", "untracked"]) {
  test(`${state} target changes make the code gate red`, (t) => {
    const { project, sha } = createProject(t);
    writeRun(project, sha);
    if (state === "untracked") {
      writeFileSync(join(project, "src", "new.js"), "export const added = true;\n");
    } else {
      writeFileSync(join(project, "src", "index.js"), "export const answer = 43;\n");
      if (state === "staged") git(project, "add", "src/index.js");
    }

    assertActionable(runGate(project, "code"), /staged|unstaged|untracked|changed|dirty/i);
  });
}

test("complete, fresh plan run exits 0", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, { phase: "plan" });

  assertGreen(runGate(project, "plan"));
});

test("plan run becomes stale when HEAD changes", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, { phase: "plan" });
  writeFileSync(join(project, "src", "index.js"), "export const answer = 43;\n");
  git(project, "add", "src/index.js");
  git(project, "commit", "--quiet", "-m", "change repository inventory");

  assertActionable(runGate(project, "plan"), /commit|HEAD|stale/i);
});

for (const state of ["staged", "unstaged", "untracked"]) {
  test(`plan run becomes stale after ${state} repository change`, (t) => {
    const { project, sha } = createProject(t);
    writeRun(project, sha, { phase: "plan" });
    if (state === "untracked") {
      writeFileSync(join(project, "src", "new.js"), "export const added = true;\n");
    } else {
      writeFileSync(
        join(project, "src", "index.js"),
        "export const answer = 43;\n",
      );
      if (state === "staged") git(project, "add", "src/index.js");
    }

    assertActionable(
      runGate(project, "plan"),
      /worktree|fingerprint|stale|changed/i,
    );
  });
}

test("plan worktree fingerprint excludes generated report writes", (t) => {
  const { project } = createProject(t);
  const generated = join(project, "qa", "reports", "tracked-plan-report.txt");
  mkdirSync(dirname(generated), { recursive: true });
  writeFileSync(generated, "before\n");
  git(project, "add", "-f", "qa/reports/tracked-plan-report.txt");
  git(project, "commit", "--quiet", "-m", "track generated plan report");
  const sha = git(project, "rev-parse", "HEAD");
  writeRun(project, sha, { phase: "plan" });
  writeFileSync(generated, "after\n");

  assertGreen(runGate(project, "plan"));
});

test("plan report worktree fingerprint must match run identity", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha, { phase: "plan" });
  updateReport(runDirectory, "boundaries", (report) =>
    report.replace(
      /^worktree-fingerprint: .+$/m,
      `worktree-fingerprint: sha256:${"f".repeat(64)}`,
    ),
  );

  assertActionable(runGate(project, "plan"), /worktree-fingerprint|fingerprint|identity/i);
});

test("touch-only plan mtime change remains green", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, { phase: "plan" });
  const newerThanReport = new Date(reportMtime.getTime() + 60_000);
  utimesSync(
    join(project, "plans", "feature.md"),
    newerThanReport,
    newerThanReport,
  );

  assertGreen(runGate(project, "plan"));
});

test("plan content change with older mtime makes fingerprint stale", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, { phase: "plan" });
  const plan = join(project, "plans", "feature.md");
  writeFileSync(plan, `${readFileSync(plan, "utf8")}\nChanged content.\n`);
  const olderThanReport = new Date(reportMtime.getTime() - 120_000);
  utimesSync(plan, olderThanReport, olderThanReport);

  assertActionable(runGate(project, "plan"), /plan|fingerprint|stale|changed/i);
});

for (const value of [undefined, "sha256:not-a-valid-fingerprint"]) {
  test(`plan run rejects ${value === undefined ? "missing" : "wrong"} planFingerprint`, (t) => {
    const { project, sha } = createProject(t);
    writeRun(project, sha, {
      phase: "plan",
      mutateRun(run) {
        if (value === undefined) delete run.planFingerprint;
        else run.planFingerprint = value;
      },
    });

    assertConfiguration(runGate(project, "plan"), /planFingerprint|fingerprint/i);
  });
}

test("plan run requires null diffBaseCommit", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, {
    phase: "plan",
    mutateRun(run) {
      run.diffBaseCommit = sha;
    },
  });

  assertConfiguration(runGate(project, "plan"), /diffBaseCommit/i);
});

test("report plan fingerprint must match run identity", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha, { phase: "plan" });
  updateReport(runDirectory, "boundaries", (report) =>
    report.replace(
      /^plan-fingerprint: .+$/m,
      `plan-fingerprint: sha256:${"f".repeat(64)}`,
    ),
  );

  assertActionable(runGate(project, "plan"), /plan-fingerprint|fingerprint|identity/i);
});

test("malformed run data is a configuration error, not a red gate", (t) => {
  const { project } = createProject(t);
  const runDirectory = join(project, "qa", "reports", "code", "20260719-070000");
  mkdirSync(runDirectory, { recursive: true });
  writeFileSync(join(runDirectory, "run.json"), "{ definitely not json\n");

  const result = runGate(project, "code");

  assert.notEqual(result.status, 0);
  assert.notEqual(result.status, 2);
  assert.match(result.stderr, /run\.json|json|malformed|configuration/i);
});

test("a completed old run remains stale after findings are resolved", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha);
  const runPath = join(runDirectory, "run.json");
  const run = JSON.parse(readFileSync(runPath, "utf8"));
  run.perConcern.boundaries.state = "fail";
  writeFileSync(runPath, `${JSON.stringify(run, null, 2)}\n`);
  const reportPath = join(runDirectory, "boundaries.md");
  const failingReport = readFileSync(reportPath, "utf8")
    .replace("verdict: PASS", "verdict: FAIL")
    .replace("findings: 0", "findings: 1")
    .replace("high: 0", "high: 1")
    .replace(
      "## Findings\nNone.",
      "## Findings\n### [high] src/index.js:2 — Fixture finding\n" +
        "Rule broken: Use the approved implementation.\n" +
        "Evidence: The fixture represents a finding that was later resolved.\n" +
        "Fix: Update the implementation.",
    );
  writeFileSync(reportPath, failingReport);
  utimesSync(reportPath, reportMtime, reportMtime);
  writeFileSync(
    join(project, "src", "index.js"),
    "export function answer() {\n  // Resolved after the old QA run.\n  return 42;\n}\n",
  );
  git(project, "add", "src/index.js");
  git(project, "commit", "--quiet", "-m", "resolve QA finding");

  assertActionable(runGate(project, "code"), /stale|new run|commit|changed/i);
});

test("a missing required concern is actionable", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, {
    mutateRun(run) {
      run.concerns = ["boundaries"];
      delete run.perConcern.reuse;
    },
  });

  assertActionable(runGate(project, "code"), /reuse/i, /missing|required|concern/i);
});

test("run concern order must match applicable concern order", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, {
    mutateRun(run) {
      run.concerns.reverse();
    },
  });

  assertConfiguration(runGate(project, "code"), /concern|order/i);
});

test("applicable concerns use ascending JS code-unit order", (t) => {
  const { project, sha } = createProject(t);
  const concerns = join(project, "qa", "concerns");
  const boundaries = readFileSync(join(concerns, "boundaries.md"), "utf8");
  const reuse = readFileSync(join(concerns, "reuse.md"), "utf8");
  rmSync(join(concerns, "boundaries.md"));
  rmSync(join(concerns, "reuse.md"));
  writeFileSync(
    join(concerns, "Zeta.md"),
    boundaries.replace("concern: boundaries", "concern: Zeta"),
  );
  writeFileSync(
    join(concerns, "alpha.md"),
    reuse.replace("concern: reuse", "concern: alpha"),
  );
  writeRun(project, sha, {
    mutateRun(run) {
      run.concerns = [];
      run.perConcern = {};
    },
  });

  assertActionable(runGate(project, "code"), /Zeta, alpha/);
});

test("a tool-error concern is actionable", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, {
    mutateRun(run) {
      run.status = "running";
      run.timestamps.completedAt = null;
      run.perConcern.reuse = {
        state: "error",
        startedAt: createdAt,
        completedAt: null,
        report: null,
        error: "fixture-check executable was not found",
      };
    },
  });

  assertActionable(
    runGate(project, "code"),
    /reuse/i,
    /error|fixture-check|tool/i,
  );
});

test("all mode accepts fresh complete code and plan runs", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha);
  writeRun(project, sha, { phase: "plan" });

  assertGreen(runGate(project, "all"));
});

test("PASS with findings below the concern threshold remains green", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha);
  updateReport(runDirectory, "boundaries", (report) =>
    report
      .replace("findings: 0", "findings: 1")
      .replace("low: 0", "low: 1")
      .replace(
        "## Findings\nNone.",
        "## Findings\n### [low] src/index.js:1 — Advisory detail\n" +
          "Rule broken: Prefer the established boundary.\n" +
          "Evidence: The fixture demonstrates a below-threshold issue.\n" +
          "Fix: Use the established boundary.",
      ),
  );

  assertGreen(runGate(project, "code"));
});

test("FAIL verdict at the concern threshold is actionable", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha, {
    mutateRun(run) {
      run.perConcern.boundaries.state = "fail";
    },
  });
  updateReport(runDirectory, "boundaries", (report) =>
    report
      .replace("verdict: PASS", "verdict: FAIL")
      .replace("findings: 0", "findings: 1")
      .replace("high: 0", "high: 1")
      .replace(
        "## Findings\nNone.",
        "## Findings\n### [high] src/index.js:1 — Blocking issue\n" +
          "Rule broken: Keep boundaries explicit.\n" +
          "Evidence: The fixture crosses a required boundary.\n" +
          "Fix: Restore the required boundary.",
      ),
  );

  assertActionable(runGate(project, "code"), /boundaries/i, /FAIL|finding/i);
});

test("report verdict must agree with threshold and severity counts", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha);
  updateReport(runDirectory, "boundaries", (report) =>
    report
      .replace("findings: 0", "findings: 1")
      .replace("high: 0", "high: 1")
      .replace(
        "## Findings\nNone.",
        "## Findings\n### [high] src/index.js:1 — Blocking issue\n" +
          "Rule broken: Keep boundaries explicit.\n" +
          "Evidence: The fixture crosses a required boundary.\n" +
          "Fix: Restore the required boundary.",
      ),
  );

  assertConfiguration(runGate(project, "code"), /verdict|threshold|contract/i);
});

test("newest timestamped run takes precedence even when malformed", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, { timestamp: "20260719-070000" });
  const newest = writeRun(project, sha, { timestamp: "20260719-080000" });
  writeFileSync(join(newest, "run.json"), "{ malformed\n");

  assertConfiguration(runGate(project, "code"), /run\.json|malformed|json/i);
});

test("impossible timestamp directory names are rejected", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, { timestamp: "20261340-256199" });

  assertConfiguration(runGate(project, "code"), /timestamp|directory/i);
});

test("timestamp-shaped run entries must be directories", (t) => {
  const { project } = createProject(t);
  mkdirSync(join(project, "qa", "reports", "code"), { recursive: true });
  writeFileSync(
    join(project, "qa", "reports", "code", "20260719-070000"),
    "not a directory\n",
  );

  assertConfiguration(runGate(project, "code"), /timestamp|directory/i);
});

test("startingCommit accepts only full Git hash lengths", (t) => {
  const { project } = createProject(t);
  writeRun(project, "f".repeat(41), { phase: "plan" });

  assertConfiguration(runGate(project, "plan"), /startingCommit|commit SHA/i);
});

for (const phases of ["[]", "[code, code]"]) {
  test(`concern phases ${phases} are rejected`, (t) => {
    const { project, sha } = createProject(t);
    writeRun(project, sha);
    const concernPath = join(project, "qa", "concerns", "boundaries.md");
    writeFileSync(
      concernPath,
      readFileSync(concernPath, "utf8").replace("[plan, code]", phases),
    );

    assertConfiguration(runGate(project, "code"), /phases|concern/i);
  });
}

test("copied qa gate installation locates its sibling evaluator", (t) => {
  const { project, sha } = createProject(t);
  cpSync(gateScript, join(project, "qa", "gate.sh"));
  cpSync(join(packageRoot, "scripts", "gate.mjs"), join(project, "qa", "gate.mjs"));
  writeRun(project, sha);

  assertGreen(runGate(project, "code", join(project, "qa", "gate.sh")));
});

test("wrapper reports a missing Node runtime as configuration error", (t) => {
  const { project } = createProject(t);
  cpSync(gateScript, join(project, "qa", "gate.sh"));
  cpSync(join(packageRoot, "scripts", "gate.mjs"), join(project, "qa", "gate.mjs"));

  assertConfiguration(
    runGate(project, "code", join(project, "qa", "gate.sh"), {
      ...process.env,
      PATH: "",
    }),
    /node|runtime|configuration|evaluator/i,
  );
});

test("wrapper reports a missing sibling evaluator as configuration error", (t) => {
  const { project } = createProject(t);
  cpSync(gateScript, join(project, "qa", "gate.sh"));

  assertConfiguration(
    runGate(project, "code", join(project, "qa", "gate.sh")),
    /gate\.mjs|evaluator|configuration/i,
  );
});

test("renamed files under the code target make the gate stale", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha);
  renameSync(join(project, "src", "index.js"), join(project, "src", "renamed.js"));
  git(project, "add", "-A", "src");

  assertActionable(runGate(project, "code"), /dirty|changed|stale/i);
});

test("generated qa reports are excluded when nested inside the target", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha, { target: "qa" });
  git(project, "add", "-f", "qa/reports");
  git(project, "commit", "--quiet", "-m", "track generated reports");
  const currentSha = git(project, "rev-parse", "HEAD");
  const runPath = join(runDirectory, "run.json");
  const run = JSON.parse(readFileSync(runPath, "utf8"));
  run.startingCommit = currentSha;
  writeFileSync(runPath, `${JSON.stringify(run, null, 2)}\n`);
  for (const concern of ["boundaries", "reuse"]) {
    updateReport(runDirectory, concern, (report) =>
      report.replace(`starting-commit: ${sha}`, `starting-commit: ${currentSha}`),
    );
  }

  assertGreen(runGate(project, "code"));
});

test("fingerprint excludes tracked generated qa report changes", (t) => {
  const { project } = createProject(t);
  const generated = join(project, "qa", "reports", "generated.txt");
  mkdirSync(dirname(generated), { recursive: true });
  writeFileSync(generated, "first\n");
  git(project, "add", "-f", "qa/reports/generated.txt");
  git(project, "commit", "--quiet", "-m", "track generated report");
  const before = fingerprint(project, ".");
  writeFileSync(generated, "second\n");

  assert.equal(fingerprint(project, "."), before);
});

test("leading-colon target is passed to git status as a literal path", (t) => {
  const { project } = createProject(t);
  mkdirSync(join(project, ":scope"));
  writeFileSync(join(project, ":scope", "index.js"), "export const value = 1;\n");
  git(project, "add", "--", ":(literal):scope");
  git(project, "commit", "--quiet", "-m", "add colon-prefixed target");
  const sha = git(project, "rev-parse", "HEAD");
  writeRun(project, sha, { target: ":scope" });
  writeFileSync(join(project, ":scope", "index.js"), "export const value = 2;\n");

  assertActionable(runGate(project, "code"), /dirty|changed|stale/i);
});

test("all mode preserves configuration errors over actionable states", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha);
  writeRun(project, sha, {
    mutateRun(run) {
      run.status = "running";
      run.timestamps.completedAt = null;
      run.perConcern.reuse = {
        state: "pending",
        startedAt: null,
        completedAt: null,
        report: null,
        error: null,
      };
    },
  });
  const planRun = writeRun(project, sha, { phase: "plan" });
  writeFileSync(join(planRun, "run.json"), "{ malformed\n");

  assertConfiguration(runGate(project, "all"), /plan|run\.json|malformed|json/i);
});

test("non-git code and plan runs require null startingCommit", (t) => {
  const project = createNonGitProject(t);
  writeRun(project, "null", {
    mutateRun(run) {
      run.startingCommit = null;
    },
  });
  writeRun(project, "null", {
    phase: "plan",
    mutateRun(run) {
      run.startingCommit = null;
    },
  });

  assertGreen(runGate(project, "all"));
});

test("plan run rejects non-null startingCommit outside git", (t) => {
  const project = createNonGitProject(t);
  writeRun(project, "f".repeat(40), { phase: "plan" });

  assertConfiguration(runGate(project, "plan"), /startingCommit|git worktree/i);
});

test("plan run rejects null startingCommit inside git", (t) => {
  const { project } = createProject(t);
  writeRun(project, "null", {
    phase: "plan",
    mutateRun(run) {
      run.startingCommit = null;
    },
  });

  assertConfiguration(runGate(project, "plan"), /startingCommit|git worktree/i);
});

test("plan run rejects non-null diffBase", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, {
    phase: "plan",
    mutateRun(run) {
      run.diffBase = "origin/main";
    },
  });

  assertConfiguration(runGate(project, "plan"), /diffBase|plan/i);
});

for (const mutation of [
  {
    name: "tools must be a string array",
    apply: (report) => report.replace('tools: ["fixture-check@1"]', "tools: fixture"),
    pattern: /tools|string array/i,
  },
  {
    name: "canonical report title is required",
    apply: (report) => report.replace("# QA report: boundaries (code)", "# Wrong title"),
    pattern: /title|QA report/i,
  },
  {
    name: "canonical Findings section is required",
    apply: (report) => report.replace("## Findings", "## Results"),
    pattern: /Findings/i,
  },
  {
    name: "zero findings require None.",
    apply: (report) => report.replace("None.", "No issues."),
    pattern: /None|findings/i,
  },
  {
    name: "code reports omit implementation constraints",
    apply: (report) =>
      `${report}\n## Constraints for implementation\n- Do something.\n`,
    pattern: /Constraints|code report/i,
  },
  {
    name: "Notes section is required",
    apply: (report) => report.replace("\n## Notes\nFixture report.\n", "\n"),
    pattern: /Notes/i,
  },
]) {
  test(`report contract: ${mutation.name}`, (t) => {
    const { project, sha } = createProject(t);
    const runDirectory = writeRun(project, sha);
    updateReport(runDirectory, "boundaries", mutation.apply);

    assertConfiguration(runGate(project, "code"), mutation.pattern);
  });
}

test("finding headings outside Findings do not affect counts", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha);
  updateReport(
    runDirectory,
    "boundaries",
    (report) =>
      report.replace(
        "## Notes\nFixture report.",
        "## Notes\nFixture report.\n### [high] This is illustrative, not a finding",
      ),
  );

  assertGreen(runGate(project, "code"));
});

test("finding blocks require Rule broken, Evidence, and Fix fields", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha);
  updateReport(runDirectory, "boundaries", (report) =>
    report
      .replace("findings: 0", "findings: 1")
      .replace("low: 0", "low: 1")
      .replace(
        "## Findings\nNone.",
        "## Findings\n### [low] src/index.js:1 — Incomplete finding\n" +
          "Rule broken: Keep boundaries explicit.\n" +
          "Fix: Restore the boundary.",
      ),
  );

  assertConfiguration(runGate(project, "code"), /Evidence|finding block/i);
});

test("plan reports require implementation constraints", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha, { phase: "plan" });
  updateReport(runDirectory, "boundaries", (report) =>
    report.replace(
      "\n## Constraints for implementation\n- Reuse the existing helper.\n",
      "",
    ),
  );

  assertConfiguration(runGate(project, "plan"), /Constraints for implementation/i);
});

test("plan constraints require a non-empty bullet", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha, { phase: "plan" });
  updateReport(runDirectory, "boundaries", (report) =>
    report.replace("- Reuse the existing helper.", "Constraints pending."),
  );

  assertConfiguration(runGate(project, "plan"), /Constraints|bullet/i);
});

test("plan finding fixes must amend the plan", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha, { phase: "plan" });
  updateReport(runDirectory, "boundaries", (report) =>
    report
      .replace("findings: 0", "findings: 1")
      .replace("low: 0", "low: 1")
      .replace(
        "## Findings\nNone.",
        "## Findings\n### [low] Design section — Missing detail\n" +
          "Rule broken: Plans identify the established boundary.\n" +
          "Evidence: The design omits the boundary decision.\n" +
          "Fix: Add the boundary decision.",
      ),
  );

  assertConfiguration(runGate(project, "plan"), /Amend the plan|Fix/i);
});

for (const subject of ["concern root", "report root", "phase root"]) {
  test(`symlinked ${subject} is rejected`, (t) => {
    const { project, sha } = createProject(t);
    writeRun(project, sha);
    const external = mkdtempSync(join(tmpdir(), "qa-gate-symlink-"));
    t.after(() => rmSync(external, { force: true, recursive: true }));
    let source;
    let link;
    if (subject === "concern root") {
      source = join(project, "qa", "concerns");
      link = source;
    } else if (subject === "report root") {
      source = join(project, "qa", "reports");
      link = source;
    } else {
      source = join(project, "qa", "reports", "code");
      link = source;
    }
    const moved = join(external, "moved");
    renameSync(source, moved);
    symlinkSync(moved, link);

    assertConfiguration(runGate(project, "code"), /symlink|containment|root/i);
  });
}

for (const subject of ["run.json", "report"]) {
  test(`symlinked ${subject} is rejected`, (t) => {
    const { project, sha } = createProject(t);
    const runDirectory = writeRun(project, sha);
    const path =
      subject === "run.json"
        ? join(runDirectory, "run.json")
        : join(runDirectory, "boundaries.md");
    const external = join(
      mkdtempSync(join(tmpdir(), "qa-gate-symlink-file-")),
      basename(path),
    );
    t.after(() => rmSync(dirname(external), { force: true, recursive: true }));
    renameSync(path, external);
    symlinkSync(external, path);

    assertConfiguration(runGate(project, "code"), /symlink|regular file|containment/i);
  });
}

test("report traversal outside its run directory is rejected", (t) => {
  const { project, sha } = createProject(t);
  const runDirectory = writeRun(project, sha);
  const runPath = join(runDirectory, "run.json");
  const run = JSON.parse(readFileSync(runPath, "utf8"));
  run.perConcern.boundaries.report = "../boundaries.md";
  writeFileSync(runPath, `${JSON.stringify(run, null, 2)}\n`);

  assertConfiguration(runGate(project, "code"), /report|containment|sibling/i);
});

test("profile-scoped concerns are omitted unless the run activates them", (t) => {
  const { project, sha } = createProject(t);
  writeFileSync(
    join(project, "qa", "concerns", "durable-objects.md"),
    `---
concern: durable-objects
tier: standard
phases: [code]
applies: [workers]
scope: ["workers/**"]
exclude: []
languages: [js]
failure-threshold: high
---

# Durable objects
`,
  );
  writeRun(project, sha, {
    mutateRun(run) {
      run.profiles = [];
    },
  });
  assertGreen(runGate(project, "code"));

  writeRun(project, sha, {
    timestamp: "20260719-070100",
    mutateRun(run) {
      run.profiles = ["workers"];
      run.concerns = ["boundaries", "durable-objects", "reuse"];
      run.perConcern = {
        boundaries: run.perConcern.boundaries,
        "durable-objects": {
          state: "pass",
          startedAt: createdAt,
          completedAt: completedAt,
          report: "durable-objects.md",
          error: null,
        },
        reuse: run.perConcern.reuse,
      };
    },
  });
  writeFileSync(
    join(project, "qa", "reports", "code", "20260719-070100", "durable-objects.md"),
    readFileSync(
      join(project, "qa", "reports", "code", "20260719-070100", "boundaries.md"),
      "utf8",
    ).replaceAll("boundaries", "durable-objects"),
  );
  utimesSync(
    join(project, "qa", "reports", "code", "20260719-070100", "durable-objects.md"),
    reportMtime,
    reportMtime,
  );
  assertGreen(runGate(project, "code"));
});

test("missing profiles.json is a configuration error", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha);
  rmSync(join(project, "qa", "profiles.json"));
  assertConfiguration(runGate(project, "code"), /profiles\.json/i);
});

test("unknown run profile is a configuration error", (t) => {
  const { project, sha } = createProject(t);
  writeRun(project, sha, {
    mutateRun(run) {
      run.profiles = ["desktop"];
    },
  });
  assertConfiguration(runGate(project, "code"), /unknown profile|desktop/i);
});
