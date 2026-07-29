import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));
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

function read(relativePath) {
  return readFileSync(join(root, relativePath), "utf8");
}

function assertCommand(relativePath, mode, argumentHint) {
  const source = read(relativePath);
  assert.match(source, /^---\n(?:.+\n)+---\n/);
  assert.match(source, /^description: .+$/m);
  if (argumentHint) {
    assert.match(
      source,
      new RegExp(`^argument-hint: ${escapeRegExp(JSON.stringify(argumentHint))}$`, "m"),
    );
  } else {
    assert.doesNotMatch(source, /^argument-hint:/m);
  }
  assert.match(source, new RegExp(`packaged qa skill[^\\n]*\\b${escapeRegExp(mode)}\\b`, "i"));
  assert.match(source, /\$ARGUMENTS/);
  assert.doesNotMatch(source, /## (?:Discover|Install|Review|Isolation|Resolve)/);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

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

test("plugin and Pi manifests discover all packaged adapters", () => {
  const plugin = JSON.parse(read(".claude-plugin/plugin.json"));
  assert.equal(plugin.name, "qa");

  const marketplace = JSON.parse(read(".claude-plugin/marketplace.json"));
  assert.equal(marketplace.name, "qa");
  assert.deepEqual(
    marketplace.plugins.map(({ name, source }) => ({ name, source })),
    [{ name: "qa", source: "." }],
  );

  const pkg = JSON.parse(read("package.json"));
  for (const path of [
    ".claude-plugin",
    "commands",
    "hooks",
    "adapters",
    "prompts",
    "extensions",
    "scripts",
    "skills",
    "templates",
  ]) {
    assert.ok(pkg.files.includes(path), `package files must include ${path}`);
  }
  assert.deepEqual(pkg.pi.skills, ["./skills"]);
  assert.deepEqual(pkg.pi.prompts, ["./prompts"]);
  assert.deepEqual(pkg.pi.extensions, ["./extensions"]);
  assert.equal(pkg.engines.node, ">=18");
  assert.match(
    pkg.peerDependencies?.["@earendil-works/pi-coding-agent"] ?? "",
    /^\^0\.80\./,
  );
  assert.equal(existsSync(join(root, "adapters", "pi-qa-gate.ts")), false);
  assert.equal(existsSync(join(root, "adapters", "claude-code-hooks.json")), false);
});

test("npm package dry-run contains every harness surface", () => {
  const result = spawnSync("npm", ["pack", "--dry-run", "--json"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const files = new Set(JSON.parse(result.stdout)[0].files.map(({ path }) => path));
  for (const required of [
    ".claude-plugin/marketplace.json",
    "commands/init.md",
    "hooks/hooks.json",
    "adapters/claude-code-stop-hook.sh",
    "prompts/qa-init.md",
    "extensions/qa-gate.ts",
    "scripts/gate.sh",
    "skills/qa/SKILL.md",
    "skills/qa/references/example-run.md",
    "skills/qa/references/pressure-scenarios.md",
    "skills/qa/references/tool-outcomes.md",
    "templates/concern-example.md",
    "templates/concern-minimal.md",
  ]) {
    assert.ok(files.has(required), `packed files must include ${required}`);
  }
});

test("QA skill router defines isolation and safe concern templates", () => {
  const skill = read("skills/qa/SKILL.md");
  assert.match(skill, /## Use another workflow when/);
  assert.match(skill, /## Isolation contract/);
  assert.match(skill, /## Common mistakes/);
  assert.match(skill, /concern-minimal\.md/);
  assert.match(skill, /references\/example-run\.md/);
  assert.match(skill, /qa\/gate\.sh run-create/);
  assert.doesNotMatch(skill, /ascending JavaScript code-unit comparator/);

  const create = read("skills/qa/references/create-concern.md");
  assert.match(create, /Choose a template tier/);
  assert.match(create, /concern-minimal\.md/);
  assert.match(create, /Default to \*\*minimal\*\*/);

  assert.ok(existsSync(join(root, "templates", "concern-minimal.md")));
  assert.ok(existsSync(join(root, "skills", "qa", "references", "example-run.md")));

  const pressure = read("skills/qa/references/pressure-scenarios.md");
  assert.match(pressure, /batching PASS.*identity drift PASS.*tool exit/s);
  assert.match(pressure, /model, date, and all three verdicts/i);

  for (const template of [
    read("templates/concern-minimal.md"),
    read("templates/concern-example.md"),
  ]) {
    assert.match(template, /^exclude: \[\]$/m);
    assert.doesNotMatch(template, /^exclude: \["\*\*\/\*\.test\.\*"\]$/m);
  }

  const contracts = read("skills/qa/references/contracts.md");
  assert.match(contracts, /When omitted, use `all`/);
  const fix = read("skills/qa/references/fix.md");
  assert.match(fix, /offer — with one explicit user\s+confirmation, never automatically/);
  assert.match(fix, /Verification is always a new full run/);
});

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

test("Claude Stop hook is loop-safe and no-ops before qa-init", (t) => {
  const active = runClaudeHook(t, {
    input: '{ "stop_hook_active": true }\n',
    project: undefined,
  });
  assert.equal(active.status, 0, active.stderr);

  const project = mkdtempSync(join(tmpdir(), "qa-hook-missing-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const missing = runClaudeHook(t, {
    input: '{"stop_hook_active":false}\n',
    project,
    gateStatus: null,
  });
  assert.equal(missing.status, 0, missing.stderr);
});

test("Claude Stop hook preserves green, red, and configuration gate results", (t) => {
  for (const [status, stderr] of [
    [0, ""],
    [2, "run qa-review-code src next\n"],
    [3, "QA gate configuration error\n"],
  ]) {
    const project = mkdtempSync(join(tmpdir(), `qa-hook-${status}-`));
    t.after(() => rmSync(project, { recursive: true, force: true }));
    const result = runClaudeHook(t, {
      input: '{"stop_hook_active":false}\n',
      project,
      gateStatus: status,
      gateStderr: stderr,
    });
    assert.equal(result.status, status);
    assert.equal(result.stderr, stderr);
  }
});

test("Claude Stop hook fails clearly for malformed input or missing project env", () => {
  const malformed = runClaudeHook(null, {
    input: "not json\n",
    project: undefined,
  });
  assert.notEqual(malformed.status, 0);
  assert.match(malformed.stderr, /hook input|json|configuration/i);

  const missingEnv = runClaudeHook(null, {
    input: '{"stop_hook_active":false}\n',
    project: undefined,
  });
  assert.notEqual(missingEnv.status, 0);
  assert.match(missingEnv.stderr, /CLAUDE_PROJECT_DIR|configuration/i);
});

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

test("Claude hook manifest invokes the bundled adapter through plugin root", () => {
  const hooks = JSON.parse(read("hooks/hooks.json"));
  const start = hooks.hooks.SessionStart[0].hooks[0];
  assert.equal(start.type, "command");
  assert.match(start.command, /\$\{CLAUDE_PLUGIN_ROOT\}\/adapters\/claude-code-session-start\.sh/);

  const stop = hooks.hooks.Stop[0].hooks[0];
  assert.equal(stop.type, "command");
  assert.match(stop.command, /\$\{CLAUDE_PLUGIN_ROOT\}\/adapters\/claude-code-stop-hook\.sh/);

  const adapter = read("adapters/claude-code-stop-hook.sh");
  assert.match(adapter, /exec bash qa\/gate\.sh code$/m);
});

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
  assert.match(source, /fingerprint !== null && fingerprint === lastFingerprint && lastStatus === 0/);
  assert.match(source, /lastStatus = result\.status/);
  assert.match(source, /\[gate, "code"\]/);
  assert.match(source, /status === 0/);
  assert.match(source, /status === 2/);
  assert.match(source, /MAX_NUDGES\s*=\s*2/);
  assert.match(source, /nudges\s*>=\s*MAX_NUDGES/);
  assert.match(source, /if \(result\.status === 0\) \{\s*nudges = 0;\s*return;\s*\}/);
  assert.ok(
    source.indexOf('[gate, "code"]') < source.indexOf("nudges >= MAX_NUDGES"),
    "the gate must still run after the reminder cap",
  );
  assert.match(source, /qa-review-code/);
  assert.doesNotMatch(source, /qa-report/);
  assert.match(source, /deliverAs:\s*"followUp"/);
  assert.match(source, /ctx\.ui\.notify\(\s*`[\s\S]*?`,\s*"error",?\s*\)/);
});
