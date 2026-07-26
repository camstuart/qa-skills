#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const root = realpathSync(process.cwd());
const mode = process.argv[2];
const validModes = new Set([
  "code",
  "plan",
  "all",
  "fingerprint",
  "plan-fingerprint",
  "concern-fingerprint",
  "run-create",
  "run-transition",
]);
const timestampDirectory = /^\d{8}-\d{6}$/;
const rfc3339Utc =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const runStatuses = new Set(["running", "completed", "aborted"]);
const concernStates = new Set([
  "pending",
  "in_progress",
  "pass",
  "fail",
  "error",
  "skipped",
]);
const severityRank = { low: 1, medium: 2, high: 3 };

function result(code, ...messages) {
  return { code, messages };
}

function configuration(message) {
  return result(3, `QA gate configuration error: ${message}`);
}

function actionable(phase, detail, recovery) {
  return result(
    2,
    `QA gate [${phase}]: ${detail}`,
    `Recovery: ${recovery}`,
  );
}

function combine(results) {
  const code = results.some((item) => item.code !== 0 && item.code !== 2)
    ? 3
    : results.some((item) => item.code === 2)
      ? 2
      : 0;
  return {
    code,
    messages: results.flatMap((item) => item.messages),
  };
}

function parseScalar(raw) {
  const value = raw.trim();
  if (value === "null") return null;
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^\d+$/.test(value)) return Number(value);
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value);
    } catch {
      throw new Error(`invalid frontmatter value: ${value}`);
    }
  }
  if (value.startsWith("[") && value.endsWith("]")) {
    if (value === "[]") return [];
    try {
      return JSON.parse(value);
    } catch {
      // YAML permits unquoted plain scalars in flow-style arrays.
    }
    return value
      .slice(1, -1)
      .split(",")
      .map((item) => parseScalar(item));
  }
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1);
  return value;
}

function parseFrontmatter(path) {
  const text = readFileSync(path, "utf8");
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) throw new Error(`${path} has missing or malformed frontmatter`);

  const data = {};
  const lines = match[1].split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const field = line.match(/^([A-Za-z][A-Za-z0-9-]*):\s*(.*)$/);
    if (!field) throw new Error(`${path} has malformed frontmatter line: ${line}`);
    if (field[2] === "") {
      // YAML block sequence: collect indented "- item" lines under a bare key.
      const items = [];
      while (index + 1 < lines.length) {
        const next = lines[index + 1];
        if (!next.trim() || next.trimStart().startsWith("#")) {
          index += 1;
          continue;
        }
        const item = next.match(/^[ \t]+-\s+(\S.*)$/);
        if (!item) break;
        items.push(parseScalar(item[1]));
        index += 1;
      }
      data[field[1]] = items.length > 0 ? items : parseScalar(field[2]);
    } else {
      data[field[1]] = parseScalar(field[2]);
    }
  }
  return { data, text, body: text.slice(match[0].length) };
}

function isTimestamp(value) {
  if (typeof value !== "string" || !rfc3339Utc.test(value)) return false;
  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/,
  );
  const [, year, month, day, hour, minute, second] = match;
  const parts = [year, month, day, hour, minute, second].map(Number);
  const date = new Date(
    Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5]),
  );
  return (
    date.getUTCFullYear() === parts[0] &&
    date.getUTCMonth() === parts[1] - 1 &&
    date.getUTCDate() === parts[2] &&
    date.getUTCHours() === parts[3] &&
    date.getUTCMinutes() === parts[4] &&
    date.getUTCSeconds() === parts[5]
  );
}

function requireTimestamp(value, field) {
  if (!isTimestamp(value)) throw new Error(`${field} must be a UTC RFC 3339 timestamp`);
}

function assertContained(parent, path, label) {
  const rel = relative(realpathSync(parent), realpathSync(path));
  if (isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) {
    throw new Error(`${label} escapes its required containment`);
  }
}

function assertDirectory(path, label) {
  const stats = lstatSync(path);
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    throw new Error(`${label} must be a non-symlinked directory`);
  }
  assertContained(root, path, label);
}

function assertRegularFile(path, label, parent = root) {
  const stats = lstatSync(path);
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new Error(`${label} must be a non-symlinked regular file`);
  }
  assertContained(parent, path, label);
}

function lexicallyExists(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

function atomicWriteJson(path, value) {
  const temporary = join(
    dirname(path),
    `.${basename(path)}.${process.pid}.${Date.now()}.tmp`,
  );
  let descriptor;
  try {
    descriptor = openSync(temporary, "wx", 0o600);
    writeFileSync(descriptor, `${JSON.stringify(value, null, 2)}\n`);
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    renameSync(temporary, path);
  } catch (error) {
    if (descriptor !== undefined) closeSync(descriptor);
    if (lexicallyExists(temporary)) unlinkSync(temporary);
    throw error;
  }
}

function isValidTimestampDirectory(value) {
  if (!timestampDirectory.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const hour = Number(value.slice(9, 11));
  const minute = Number(value.slice(11, 13));
  const second = Number(value.slice(13, 15));
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  );
}

function normalizeTargetInput(target) {
  if (typeof target !== "string" || target.length === 0 || target.includes("\0")) {
    throw new Error("target must be a non-empty path");
  }

  const candidate = realpathSync(isAbsolute(target) ? target : resolve(root, target));
  const rel = relative(root, candidate);
  if (isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) {
    throw new Error(`target escapes the project: ${target}`);
  }
  const normalized = rel === "" ? "." : rel.split(sep).join("/");
  return { normalized, path: candidate };
}

function normalizedTarget(target) {
  if (isAbsolute(target)) throw new Error("run target must be project-relative");
  const normalized = normalizeTargetInput(target);
  if (target !== normalized.normalized) {
    throw new Error(
      `run target is not normalized: ${target} (expected ${normalized.normalized})`,
    );
  }
  return normalized.path;
}

function compareCodeUnit(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pathMatchesProfilePattern(path, pattern) {
  if (typeof pattern !== "string" || pattern.length === 0 || pattern.includes("\0")) {
    throw new Error(`invalid profile path pattern: ${pattern}`);
  }
  if (pattern.startsWith("/") || pattern.includes("\\")) {
    throw new Error(`profile path must be project-relative with / separators: ${pattern}`);
  }
  let body = pattern;
  let tree = false;
  if (body.endsWith("/**")) {
    tree = true;
    body = body.slice(0, -3);
  }
  if (body.length === 0) throw new Error(`invalid profile path pattern: ${pattern}`);
  if (body.includes("**")) {
    throw new Error(`unsupported profile path pattern: ${pattern}`);
  }
  const escaped = body.split("*").map(escapeRegExp).join("[^/]*");
  if (tree) return new RegExp(`^${escaped}(?:/.*)?$`).test(path);
  return (
    new RegExp(`^${escaped}$`).test(path) ||
    new RegExp(`^${escaped}/`).test(path)
  );
}

function loadProfiles() {
  const path = join(root, "qa", "profiles.json");
  if (!lexicallyExists(path)) throw new Error("qa/profiles.json is missing");
  assertRegularFile(path, "qa/profiles.json");
  let document;
  try {
    document = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`qa/profiles.json is malformed JSON: ${error.message}`);
  }
  if (!document || typeof document !== "object" || Array.isArray(document)) {
    throw new Error("qa/profiles.json must contain a JSON object");
  }
  if (document.schemaVersion !== 1) {
    throw new Error("qa/profiles.json schemaVersion must be 1");
  }
  if (
    !document.profiles ||
    typeof document.profiles !== "object" ||
    Array.isArray(document.profiles)
  ) {
    throw new Error("qa/profiles.json profiles must be an object");
  }
  const profiles = new Map();
  for (const name of Object.keys(document.profiles).sort(compareCodeUnit)) {
    if (name === "always") {
      throw new Error('qa/profiles.json must not define a profile named "always"');
    }
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name)) {
      throw new Error(`qa/profiles.json has an invalid profile name: ${name}`);
    }
    const entry = document.profiles[name];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`qa/profiles.json profile "${name}" must be an object`);
    }
    if (
      !Array.isArray(entry.paths) ||
      entry.paths.length === 0 ||
      entry.paths.some((item) => typeof item !== "string" || item.length === 0)
    ) {
      throw new Error(`qa/profiles.json profile "${name}" paths must be a non-empty string array`);
    }
    for (const pattern of entry.paths) pathMatchesProfilePattern("probe", pattern);
    profiles.set(name, entry.paths);
  }
  return profiles;
}

function validateRunProfiles(profiles, knownProfiles) {
  if (
    !Array.isArray(profiles) ||
    profiles.some((item) => typeof item !== "string") ||
    new Set(profiles).size !== profiles.length
  ) {
    throw new Error("run.json profiles must be a unique ordered string array");
  }
  if (profiles.includes("always")) {
    throw new Error('run.json profiles must not contain "always"');
  }
  for (const name of profiles) {
    if (!knownProfiles.has(name)) {
      throw new Error(`run.json profiles contains unknown profile "${name}"`);
    }
  }
  const sorted = [...profiles].sort(compareCodeUnit);
  if (profiles.some((name, index) => name !== sorted[index])) {
    throw new Error(
      `run.json profiles must be sorted by ascending JS code-unit order: ${sorted.join(", ")}`,
    );
  }
}

function concernSelected(applies, activeProfiles) {
  if (applies.includes("always")) return true;
  return applies.some((name) => activeProfiles.includes(name));
}

function validateConcernGlob(pattern, field) {
  if (
    typeof pattern !== "string" ||
    pattern.length === 0 ||
    pattern.includes("\0") ||
    pattern.startsWith("/") ||
    pattern.includes("\\")
  ) {
    throw new Error(`${field} glob must be a project-relative path using / separators`);
  }
  const segments = pattern.split("/");
  if (
    segments.some(
      (segment) =>
        segment.length === 0 ||
        segment === "." ||
        segment === ".." ||
        (/[*]/.test(segment) && segment.includes("**") && segment !== "**") ||
        /[?\[\]{}]/.test(segment),
    )
  ) {
    throw new Error(`${field} contains an unsupported glob: ${pattern}`);
  }
}

function validateStringArray(value, field, { empty = false } = {}) {
  if (
    !Array.isArray(value) ||
    (!empty && value.length === 0) ||
    new Set(value).size !== value.length ||
    value.some((item) => typeof item !== "string" || item.length === 0)
  ) {
    throw new Error(`${field} must be a ${empty ? "unique" : "non-empty unique"} string array`);
  }
}

function loadApplicableConcerns(phase, activeProfiles, knownProfiles) {
  const directory = join(root, "qa", "concerns");
  if (!lexicallyExists(directory)) throw new Error("qa/concerns is missing");
  assertDirectory(directory, "qa/concerns concern root");

  const applicable = new Map();
  let phaseDeclared = 0;
  for (const entry of readdirSync(directory, { withFileTypes: true })
    .filter((item) => item.name.endsWith(".md"))
    .sort((a, b) => compareCodeUnit(a.name, b.name))) {
    const path = join(directory, entry.name);
    assertRegularFile(path, `concern file ${entry.name}`, directory);
    const { data } = parseFrontmatter(path);
    const expectedSlug = basename(entry.name, ".md");
    if (typeof data.concern !== "string" || data.concern !== expectedSlug) {
      throw new Error(`${path} concern must equal filename slug "${expectedSlug}"`);
    }
    if (
      !Array.isArray(data.phases) ||
      data.phases.length === 0 ||
      new Set(data.phases).size !== data.phases.length ||
      data.phases.some((item) => item !== "code" && item !== "plan")
    ) {
      throw new Error(`${path} phases must be an array containing code and/or plan`);
    }
    if (
      !Array.isArray(data.applies) ||
      data.applies.length === 0 ||
      new Set(data.applies).size !== data.applies.length ||
      data.applies.some((item) => typeof item !== "string" || item.length === 0)
    ) {
      throw new Error(`${path} applies must be a non-empty unique string array`);
    }
    for (const token of data.applies) {
      if (token !== "always" && !knownProfiles.has(token)) {
        throw new Error(`${path} applies contains unknown profile "${token}"`);
      }
    }
    if (!["fast", "standard", "frontier"].includes(data.tier)) {
      throw new Error(`${path} has an invalid tier`);
    }
    if (
      Object.prototype.hasOwnProperty.call(data, "plan-tier") &&
      !["fast", "standard", "frontier"].includes(data["plan-tier"])
    ) {
      throw new Error(`${path} has an invalid plan-tier`);
    }
    validateStringArray(data.scope, `${path} scope`);
    validateStringArray(data.exclude, `${path} exclude`, { empty: true });
    for (const pattern of data.scope) validateConcernGlob(pattern, `${path} scope`);
    for (const pattern of data.exclude) validateConcernGlob(pattern, `${path} exclude`);
    validateStringArray(data.languages, `${path} languages`);
    if (
      data.languages.some(
        (language) => !/^[A-Za-z][A-Za-z0-9_+.-]*$/.test(language),
      )
    ) {
      throw new Error(`${path} languages contains an invalid token`);
    }
    if (!["high", "medium", "low"].includes(data["failure-threshold"])) {
      throw new Error(`${path} has an invalid failure-threshold`);
    }
    if (data.phases.includes(phase)) {
      phaseDeclared += 1;
      if (concernSelected(data.applies, activeProfiles)) {
        applicable.set(data.concern, data["failure-threshold"]);
      }
    }
  }
  return { applicable, phaseDeclared };
}

function selectNewestRun(phase) {
  const reportsRoot = join(root, "qa", "reports");
  const directory = join(reportsRoot, phase);
  if (!lexicallyExists(reportsRoot)) return null;
  assertDirectory(reportsRoot, "qa/reports report root");
  if (!lexicallyExists(directory)) return null;
  assertDirectory(directory, `qa/reports/${phase} phase root`);
  const candidates = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) {
      if (timestampDirectory.test(entry.name)) {
        throw new Error(
          `qa/reports/${phase}/${entry.name} must be a timestamped run directory`,
        );
      }
      continue;
    }
    if (!isValidTimestampDirectory(entry.name)) {
      throw new Error(
        `qa/reports/${phase}/${entry.name} is not a valid UTC timestamp directory`,
      );
    }
    const path = join(directory, entry.name);
    assertDirectory(path, `run directory ${entry.name}`);
    assertContained(directory, path, `run directory ${entry.name}`);
    candidates.push(entry.name);
  }
  candidates.sort().reverse();
  return candidates.length === 0
    ? null
    : {
        name: candidates[0],
        relativePath: `qa/reports/${phase}/${candidates[0]}`,
        path: join(directory, candidates[0]),
      };
}

function validateRun(run, phase, runDirectory) {
  if (!run || typeof run !== "object" || Array.isArray(run)) {
    throw new Error("run.json must contain a JSON object");
  }
  if (run.schemaVersion !== 2) throw new Error("run.json schemaVersion must be 2");
  if (run.phase !== phase) throw new Error(`run.json phase must be "${phase}"`);
  const targetPath = normalizedTarget(run.target);
  if (phase === "code" && !statSync(targetPath).isDirectory()) {
    throw new Error("a code run target must be a directory");
  }
  if (phase === "plan" && !statSync(targetPath).isFile()) {
    throw new Error("a plan run target must be a file");
  }
  if (
    !Array.isArray(run.concerns) ||
    run.concerns.some((item) => typeof item !== "string") ||
    new Set(run.concerns).size !== run.concerns.length
  ) {
    throw new Error("run.json concerns must be a unique ordered string array");
  }
  if (!Object.prototype.hasOwnProperty.call(run, "profiles")) {
    throw new Error("run.json profiles is required");
  }
  if (
    run.diffBase !== null &&
    (typeof run.diffBase !== "string" || run.diffBase.length === 0)
  ) {
    throw new Error("run.json diffBase must be null or a non-empty string");
  }
  if (phase === "plan" && run.diffBase !== null) {
    throw new Error("run.json diffBase must be null for plan runs");
  }
  if (
    run.diffBaseCommit !== null &&
    (typeof run.diffBaseCommit !== "string" ||
      !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(run.diffBaseCommit))
  ) {
    throw new Error("run.json diffBaseCommit must be null or a full commit SHA");
  }
  if (
    phase !== "code" ||
    run.diffBase === null
      ? run.diffBaseCommit !== null
      : run.diffBaseCommit === null
  ) {
    throw new Error(
      "run.json diffBaseCommit must be a full SHA exactly when a code diffBase is set",
    );
  }
  if (
    run.startingCommit !== null &&
    (typeof run.startingCommit !== "string" ||
      !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(run.startingCommit))
  ) {
    throw new Error("run.json startingCommit must be null or a full commit SHA");
  }
  if (
    typeof run.worktreeFingerprint !== "string" ||
    !/^sha256:[0-9a-f]{64}$/.test(run.worktreeFingerprint)
  ) {
    throw new Error(
      "run.json worktreeFingerprint must be sha256:<64 lowercase hex>",
    );
  }
  if (
    run.planFingerprint !== null &&
    (typeof run.planFingerprint !== "string" ||
      !/^sha256:[0-9a-f]{64}$/.test(run.planFingerprint))
  ) {
    throw new Error(
      "run.json planFingerprint must be null or sha256:<64 lowercase hex>",
    );
  }
  if (
    typeof run.concernFingerprint !== "string" ||
    !/^sha256:[0-9a-f]{64}$/.test(run.concernFingerprint)
  ) {
    throw new Error(
      "run.json concernFingerprint must be sha256:<64 lowercase hex>",
    );
  }
  if (
    (phase === "plan" && run.planFingerprint === null) ||
    (phase !== "plan" && run.planFingerprint !== null)
  ) {
    throw new Error(
      "run.json planFingerprint must be set exactly for plan runs",
    );
  }
  if (!runStatuses.has(run.status)) throw new Error("run.json has an invalid status");
  if (!run.timestamps || typeof run.timestamps !== "object") {
    throw new Error("run.json timestamps is required");
  }
  for (const field of ["createdAt", "startedAt", "updatedAt"]) {
    requireTimestamp(run.timestamps[field], `timestamps.${field}`);
  }
  if (
    Date.parse(run.timestamps.createdAt) > Date.parse(run.timestamps.startedAt) ||
    Date.parse(run.timestamps.startedAt) > Date.parse(run.timestamps.updatedAt)
  ) {
    throw new Error("run.json timestamps are out of order");
  }
  if (run.status === "running") {
    if (run.timestamps.completedAt !== null) {
      throw new Error("a running run must have a null completedAt");
    }
  } else {
    requireTimestamp(run.timestamps.completedAt, "timestamps.completedAt");
    if (
      Date.parse(run.timestamps.updatedAt) >
      Date.parse(run.timestamps.completedAt)
    ) {
      throw new Error("run completion precedes its last update");
    }
  }

  if (
    !run.perConcern ||
    typeof run.perConcern !== "object" ||
    Array.isArray(run.perConcern)
  ) {
    throw new Error("run.json perConcern must be an object");
  }
  const keys = Object.keys(run.perConcern);
  if (
    keys.length !== run.concerns.length ||
    keys.some((key) => !run.concerns.includes(key))
  ) {
    throw new Error("run.json concerns and perConcern keys must have equal slug sets");
  }

  for (const concern of run.concerns) {
    const entry = run.perConcern[concern];
    validateConcernState(entry, concern);
    if (
      entry.startedAt !== null &&
      Date.parse(entry.startedAt) < Date.parse(run.timestamps.startedAt)
    ) {
      throw new Error(`concern "${concern}" starts before its run`);
    }
    if (
      entry.completedAt !== null &&
      Date.parse(entry.completedAt) >
        Date.parse(run.timestamps.completedAt ?? run.timestamps.updatedAt)
    ) {
      throw new Error(`concern "${concern}" completes after its run timestamp`);
    }
  }
  if (
    run.status === "completed" &&
    run.concerns.some(
      (concern) => !["pass", "fail", "skipped"].includes(run.perConcern[concern].state),
    )
  ) {
    throw new Error("a completed run contains a non-terminal concern");
  }
  if (
    run.status === "running" &&
    run.concerns.every((concern) =>
      ["pass", "fail", "skipped"].includes(run.perConcern[concern].state),
    )
  ) {
    throw new Error("a running run cannot have only terminal concerns");
  }

  return { targetPath, runDirectory };
}

function validateConcernState(entry, concern) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw new Error(`concern "${concern}" state entry is malformed`);
  }
  if (!concernStates.has(entry.state)) {
    throw new Error(`concern "${concern}" has an invalid state`);
  }
  const nullableTimestamp = (value, field) => {
    if (value !== null) requireTimestamp(value, `perConcern.${concern}.${field}`);
  };
  nullableTimestamp(entry.startedAt, "startedAt");
  nullableTimestamp(entry.completedAt, "completedAt");

  if (entry.state === "pending") {
    if (
      entry.startedAt !== null ||
      entry.completedAt !== null ||
      entry.report !== null ||
      entry.error !== null
    ) {
      throw new Error(`pending concern "${concern}" has inconsistent fields`);
    }
  } else if (entry.state === "in_progress") {
    if (
      !isTimestamp(entry.startedAt) ||
      entry.completedAt !== null ||
      entry.report !== null ||
      entry.error !== null
    ) {
      throw new Error(`in_progress concern "${concern}" has inconsistent fields`);
    }
  } else if (entry.state === "pass" || entry.state === "fail") {
    if (
      !isTimestamp(entry.startedAt) ||
      !isTimestamp(entry.completedAt) ||
      entry.report !== `${concern}.md` ||
      entry.error !== null
    ) {
      throw new Error(`terminal concern "${concern}" has inconsistent report fields`);
    }
    if (Date.parse(entry.startedAt) > Date.parse(entry.completedAt)) {
      throw new Error(`concern "${concern}" completion precedes its start`);
    }
  } else if (entry.state === "error") {
    if (
      !isTimestamp(entry.startedAt) ||
      entry.completedAt !== null ||
      entry.report !== null ||
      typeof entry.error !== "string" ||
      entry.error.length === 0
    ) {
      throw new Error(`error concern "${concern}" has inconsistent fields`);
    }
  } else {
    if (
      !isTimestamp(entry.startedAt) ||
      !isTimestamp(entry.completedAt) ||
      entry.report !== null ||
      entry.error !== null
    ) {
      throw new Error(`skipped concern "${concern}" has inconsistent fields`);
    }
    if (Date.parse(entry.startedAt) > Date.parse(entry.completedAt)) {
      throw new Error(`concern "${concern}" completion precedes its start`);
    }
  }
}

function validateReport(path, run, concern, runInfo, failureThreshold) {
  if (!lexicallyExists(path)) return { missing: true };
  assertRegularFile(path, `report for concern "${concern}"`, runInfo.path);
  const { data, body } = parseFrontmatter(path);
  const entry = run.perConcern[concern];
  const expected = {
    "schema-version": 2,
    run: runInfo.relativePath,
    phase: run.phase,
    target: run.target,
    concern,
    "starting-commit": run.startingCommit,
    "worktree-fingerprint": run.worktreeFingerprint,
    "plan-fingerprint": run.planFingerprint,
    "concern-fingerprint": run.concernFingerprint,
    "diff-base": run.diffBase,
    "diff-base-commit": run.diffBaseCommit,
    "started-at": entry.startedAt,
    "completed-at": entry.completedAt,
  };
  for (const [field, value] of Object.entries(expected)) {
    if (data[field] !== value) {
      return {
        identityMismatch: `${field} does not match run identity`,
      };
    }
  }
  if (!["PASS", "FAIL"].includes(data.verdict)) {
    throw new Error(`${path} verdict must be PASS or FAIL`);
  }
  if (
    !Array.isArray(data.tools) ||
    data.tools.some((tool) => typeof tool !== "string")
  ) {
    throw new Error(`${path} tools must be a string array`);
  }
  for (const field of ["findings", "high", "medium", "low"]) {
    if (!Number.isInteger(data[field]) || data[field] < 0) {
      throw new Error(`${path} ${field} must be a non-negative integer`);
    }
  }
  if (data.high + data.medium + data.low !== data.findings) {
    throw new Error(`${path} severity counts do not equal findings`);
  }

  const expectedTitle = `# QA report: ${concern} (${run.phase})`;
  const bodyLines = body.split(/\r?\n/);
  const firstContent = bodyLines.find((line) => line.trim() !== "");
  if (firstContent !== expectedTitle) {
    throw new Error(`${path} must start with canonical title "${expectedTitle}"`);
  }
  const findingsHeadings = bodyLines
    .map((line, index) => (line === "## Findings" ? index : -1))
    .filter((index) => index >= 0);
  if (findingsHeadings.length !== 1) {
    throw new Error(`${path} must contain exactly one canonical Findings section`);
  }
  const findingsStart = findingsHeadings[0] + 1;
  let findingsEnd = bodyLines.length;
  for (let index = findingsStart; index < bodyLines.length; index += 1) {
    if (/^## /.test(bodyLines[index])) {
      findingsEnd = index;
      break;
    }
  }
  const findingsBody = bodyLines.slice(findingsStart, findingsEnd);
  const findingsText = findingsBody.join("\n").trim();
  if (data.findings === 0 && findingsText !== "None.") {
    throw new Error(`${path} must use None. when findings is zero`);
  }
  if (data.findings > 0 && findingsText === "None.") {
    throw new Error(`${path} cannot use None. when findings are present`);
  }
  if (
    data.findings > 0 &&
    !findingsBody.find((line) => line.trim() !== "")?.startsWith("### ")
  ) {
    throw new Error(`${path} Findings must contain only canonical finding blocks`);
  }

  const actual = { high: 0, medium: 0, low: 0 };
  const blocks = [];
  for (let index = 0; index < findingsBody.length; index += 1) {
    const line = findingsBody[index];
    if (!line.startsWith("### ")) continue;
    const heading = line.match(
      /^### \[(high|medium|low)\] (.+) — (\S.*)$/,
    );
    if (!heading) {
      throw new Error(`${path} has a malformed finding heading`);
    }
    actual[heading[1]] += 1;
    const nextHeading = findingsBody.findIndex(
      (candidate, candidateIndex) =>
        candidateIndex > index && candidate.startsWith("### "),
    );
    const end = nextHeading === -1 ? findingsBody.length : nextHeading;
    const fields = findingsBody
      .slice(index + 1, end)
      .filter((candidate) => candidate.trim() !== "");
    if (
      fields.length !== 3 ||
      !/^Rule broken: \S/.test(fields[0]) ||
      !/^Evidence: \S/.test(fields[1]) ||
      !/^Fix: \S/.test(fields[2])
    ) {
      throw new Error(
        `${path} finding block must contain exact Rule broken, Evidence, and Fix fields`,
      );
    }
    if (run.phase === "plan" && !fields[2].startsWith("Fix: Amend the plan:")) {
      throw new Error(
        `${path} plan finding Fix must begin exactly "Fix: Amend the plan:"`,
      );
    }
    blocks.push(heading);
    index = end - 1;
  }
  if (
    blocks.length !== data.findings ||
    actual.high !== data.high ||
    actual.medium !== data.medium ||
    actual.low !== data.low
  ) {
    throw new Error(`${path} finding headings do not match frontmatter counts`);
  }
  const thresholdRank = severityRank[failureThreshold];
  const expectedVerdict =
    Object.entries(actual).some(
      ([severity, count]) => count > 0 && severityRank[severity] >= thresholdRank,
    )
      ? "FAIL"
      : "PASS";
  if (data.verdict !== expectedVerdict) {
    throw new Error(
      `${path} verdict does not match failure threshold ${failureThreshold}`,
    );
  }
  if ((data.verdict === "PASS") !== (entry.state === "pass")) {
    return { identityMismatch: "verdict does not match concern state" };
  }
  const notesHeadings = bodyLines
    .map((line, index) => (line === "## Notes" ? index : -1))
    .filter((index) => index >= 0);
  if (notesHeadings.length !== 1 || notesHeadings[0] <= findingsHeadings[0]) {
    throw new Error(`${path} must contain one canonical Notes section after Findings`);
  }
  const constraintsHeadings = bodyLines
    .map((line, index) =>
      /^## Constraints for implementation\s*$/.test(line) ? index : -1,
    )
    .filter((index) => index >= 0);
  if (run.phase === "plan" && constraintsHeadings.length !== 1) {
    throw new Error(`${path} is missing Constraints for implementation`);
  }
  if (run.phase === "plan") {
    const start = constraintsHeadings[0] + 1;
    let end = bodyLines.length;
    for (let index = start; index < bodyLines.length; index += 1) {
      if (/^## /.test(bodyLines[index])) {
        end = index;
        break;
      }
    }
    if (!bodyLines.slice(start, end).some((line) => /^- \S/.test(line))) {
      throw new Error(
        `${path} Constraints for implementation requires a non-empty imperative bullet`,
      );
    }
  }
  if (run.phase === "code" && constraintsHeadings.length > 0) {
    throw new Error(`${path} code report must omit Constraints for implementation`);
  }
  return {
    verdict: data.verdict,
    findings: data.findings,
    mtimeMs: statSync(path).mtimeMs,
  };
}

function git(...args) {
  const execution = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
  });
  if (execution.error) throw new Error(`could not execute git: ${execution.error.message}`);
  return execution;
}

function gitBuffer(...args) {
  const execution = spawnSync("git", args, {
    cwd: root,
    encoding: "buffer",
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (execution.error) throw new Error(`could not execute git: ${execution.error.message}`);
  if (execution.status !== 0) {
    throw new Error(
      `git ${args[0]} failed: ${execution.stderr.toString("utf8").trim()}`,
    );
  }
  return execution.stdout;
}

function changedWorktreePaths() {
  const pathspecs = targetPathspecs(".");
  const commands = [
    ["diff", "--cached", "--name-only", "-z", "--no-ext-diff", "--no-renames", "--", ...pathspecs],
    ["diff", "--name-only", "-z", "--no-ext-diff", "--no-renames", "--", ...pathspecs],
    ["ls-files", "--others", "--exclude-standard", "-z", "--", ...pathspecs],
  ];
  return [
    ...new Set(
      commands.flatMap((args) =>
        gitBuffer(...args).toString("utf8").split("\0").filter(Boolean),
      ),
    ),
  ].sort(compareCodeUnit);
}

function pathIsInsideTarget(path, target) {
  return target === "." || path === target || path.startsWith(`${target}/`);
}

function gitContext() {
  const probe = git("rev-parse", "--is-inside-work-tree");
  if (probe.status !== 0) {
    if (/not a git repository/i.test(probe.stderr)) return { inWorktree: false };
    throw new Error(`git worktree detection failed: ${probe.stderr.trim()}`);
  }
  if (probe.stdout.trim() !== "true") return { inWorktree: false };
  const head = git("rev-parse", "HEAD");
  if (head.status !== 0) {
    throw new Error(`git could not read HEAD: ${head.stderr.trim()}`);
  }
  return { inWorktree: true, head: head.stdout.trim() };
}

function resolveCommit(token) {
  const resolved = git(
    "rev-parse",
    "--verify",
    "--end-of-options",
    `${token}^{commit}`,
  );
  if (resolved.status !== 0) return null;
  const commit = resolved.stdout.trim();
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit) ? commit : null;
}

function targetPathspecs(target) {
  const pathspecs = [`:(literal)${target}`];
  if (
    target === "." ||
    target === "qa/reports" ||
    "qa/reports".startsWith(`${target}/`)
  ) {
    pathspecs.push(":(exclude)qa/reports", ":(exclude)qa/reports/**");
  }
  return pathspecs;
}

function addFrame(hash, label, value) {
  const labelBytes = Buffer.from(label, "utf8");
  const valueBytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const lengths = Buffer.alloc(12);
  lengths.writeUInt32BE(labelBytes.length, 0);
  lengths.writeBigUInt64BE(BigInt(valueBytes.length), 4);
  hash.update(lengths);
  hash.update(labelBytes);
  hash.update(valueBytes);
}

function computeConcernFingerprint(concerns) {
  const hash = createHash("sha256");
  for (const concern of concerns) {
    const path = join(root, "qa", "concerns", `${concern}.md`);
    assertRegularFile(path, `concern file ${concern}.md`, join(root, "qa", "concerns"));
    addFrame(hash, "concern-slug", concern);
    addFrame(hash, "concern-bytes", readFileSync(path));
  }
  return `sha256:${hash.digest("hex")}`;
}

function computeWorktreeFingerprint(target) {
  const pathspecs = targetPathspecs(target);
  const status = gitBuffer(
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--",
    ...pathspecs,
  );
  const cached = gitBuffer(
    "diff",
    "--cached",
    "--binary",
    "--no-ext-diff",
    "HEAD",
    "--",
    ...pathspecs,
  );
  const unstaged = gitBuffer(
    "diff",
    "--binary",
    "--no-ext-diff",
    "--",
    ...pathspecs,
  );
  const untrackedOutput = gitBuffer(
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ...pathspecs,
  );
  const untracked = untrackedOutput
    .toString("utf8")
    .split("\0")
    .filter(Boolean)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const hash = createHash("sha256");
  addFrame(hash, "porcelain-status-v1-z", status);
  addFrame(hash, "cached-binary-diff-head", cached);
  addFrame(hash, "unstaged-binary-diff", unstaged);
  for (const path of untracked) {
    const absolute = join(root, path);
    const rel = relative(root, absolute);
    if (isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) {
      throw new Error(`untracked path escapes the project: ${path}`);
    }
    const stats = lstatSync(absolute);
    addFrame(hash, "untracked-path", Buffer.from(path, "utf8"));
    addFrame(hash, "untracked-mode", Buffer.from(stats.mode.toString(8), "ascii"));
    if (stats.isSymbolicLink()) {
      addFrame(
        hash,
        "untracked-symlink-target",
        readlinkSync(absolute, { encoding: "buffer" }),
      );
    } else if (stats.isFile()) {
      addFrame(hash, "untracked-file-bytes", readFileSync(absolute));
    } else {
      throw new Error(`untracked path is not a file or symlink: ${path}`);
    }
  }
  return `sha256:${hash.digest("hex")}`;
}

function computeFilesystemFingerprint(target) {
  const hash = createHash("sha256");
  const walk = (directory, relativeDirectory) => {
    const entries = readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
      compareCodeUnit(a.name, b.name),
    );
    for (const entry of entries) {
      const path = relativeDirectory
        ? `${relativeDirectory}/${entry.name}`
        : entry.name;
      if (path === "qa/reports" || path.startsWith("qa/reports/")) continue;
      const absolute = join(directory, entry.name);
      const stats = lstatSync(absolute);
      if (stats.isDirectory()) {
        walk(absolute, path);
        continue;
      }
      addFrame(hash, "filesystem-path", path);
      addFrame(hash, "filesystem-mode", stats.mode.toString(8));
      if (stats.isSymbolicLink()) {
        addFrame(
          hash,
          "filesystem-symlink-target",
          readlinkSync(absolute, { encoding: "buffer" }),
        );
      } else if (stats.isFile()) {
        addFrame(hash, "filesystem-file-bytes", readFileSync(absolute));
      } else {
        throw new Error(`filesystem path is not a file or symlink: ${path}`);
      }
    }
  };

  // ponytail: full-tree hashing; require Git if very large non-Git trees become slow.
  walk(join(root, target), target === "." ? "" : target);
  return `sha256:${hash.digest("hex")}`;
}

function computeProjectFingerprint(context) {
  return context.inWorktree
    ? computeWorktreeFingerprint(".")
    : computeFilesystemFingerprint(".");
}

function computePlanFingerprint(path) {
  return `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;
}

function evaluatePhase(phase) {
  let applicable;
  let runInfo;
  let run;
  let validated;
  let knownProfiles;
  try {
    knownProfiles = loadProfiles();
    runInfo = selectNewestRun(phase);
    if (!runInfo) {
      if (loadApplicableConcerns(phase, [], knownProfiles).phaseDeclared === 0) {
        return result(
          0,
          `QA gate [${phase}]: no concern declares the ${phase} phase; nothing to run.`,
        );
      }
      return actionable(
        phase,
        "no timestamped QA run exists.",
        `run ${phase} QA for all applicable concerns.`,
      );
    }
    const runPath = join(runInfo.path, "run.json");
    if (!lexicallyExists(runPath)) {
      return actionable(
        phase,
        `newest run ${runInfo.relativePath} is missing run.json.`,
        `start a new ${phase} QA run; do not reuse the incomplete run directory.`,
      );
    }
    try {
      assertRegularFile(runPath, "run.json", runInfo.path);
      run = JSON.parse(readFileSync(runPath, "utf8"));
    } catch (error) {
      return configuration(`${runPath} is malformed or unreadable JSON: ${error.message}`);
    }
    validated = validateRun(run, phase, runInfo);
    validateRunProfiles(run.profiles, knownProfiles);
    applicable = loadApplicableConcerns(phase, run.profiles, knownProfiles).applicable;
  } catch (error) {
    return configuration(error.message);
  }

  const applicableSlugs = [...applicable.keys()];
  const missingConcerns = applicableSlugs.filter(
    (concern) => !run.concerns.includes(concern),
  );
  if (missingConcerns.length > 0) {
    return actionable(
      phase,
      `required concern(s) missing from the frozen run: ${missingConcerns.join(", ")}.`,
      `start a new ${phase} QA run including concern(s) ${missingConcerns.join(", ")}.`,
    );
  }
  const extraConcerns = run.concerns.filter(
    (concern) => !applicable.has(concern),
  );
  if (extraConcerns.length > 0) {
    return configuration(
      `${runInfo.relativePath}/run.json contains non-applicable concern(s): ${extraConcerns.join(", ")}`,
    );
  }
  if (
    run.concerns.some(
      (concern, index) => concern !== applicableSlugs[index],
    )
  ) {
    return configuration(
      `${runInfo.relativePath}/run.json concern order must exactly match applicable concern order: ${applicableSlugs.join(", ")}`,
    );
  }
  if (run.concernFingerprint !== computeConcernFingerprint(run.concerns)) {
    return actionable(
      phase,
      "concern definitions changed after this run started.",
      `start a new ${phase} QA run so every report uses the current concern definitions.`,
    );
  }

  const actionableResults = [];
  const reportResults = new Map();
  for (const concern of run.concerns) {
    const entry = run.perConcern[concern];
    if (entry.state === "pending" || entry.state === "in_progress") {
      actionableResults.push(
        actionable(
          phase,
          `concern "${concern}" is ${entry.state}.`,
          `resume ${runInfo.relativePath} and complete concern "${concern}".`,
        ),
      );
      continue;
    }
    if (entry.state === "error") {
      actionableResults.push(
        actionable(
          phase,
          `concern "${concern}" has an evaluator error: ${entry.error}`,
          `fix "${entry.error}", then resume concern "${concern}" in ${runInfo.relativePath}.`,
        ),
      );
      continue;
    }
    if (entry.state === "skipped") continue;

    const reportPath = join(runInfo.path, entry.report);
    let report;
    try {
      report = validateReport(
        reportPath,
        run,
        concern,
        runInfo,
        applicable.get(concern),
      );
    } catch (error) {
      return configuration(error.message);
    }
    if (report.missing) {
      actionableResults.push(
        actionable(
          phase,
          `concern "${concern}" is missing report ${entry.report}.`,
          `rerun concern "${concern}" and write its canonical report.`,
        ),
      );
      continue;
    }
    if (report.identityMismatch) {
      actionableResults.push(
        actionable(
          phase,
          `concern "${concern}" report identity mismatch: ${report.identityMismatch}.`,
          `rerun concern "${concern}" for target "${run.target}" at commit ${run.startingCommit ?? "null"}.`,
        ),
      );
      continue;
    }
    reportResults.set(concern, report);
    if (entry.state === "fail" || report.verdict === "FAIL") {
      actionableResults.push(
        actionable(
          phase,
          `concern "${concern}" has ${report.verdict} verdict with ${report.findings} finding(s).`,
          `resolve concern "${concern}" findings, then start a fresh ${phase} QA run.`,
        ),
      );
    }
  }

  if (run.status !== "completed") {
    actionableResults.push(
      actionable(
        phase,
        `run status is ${run.status}, not completed.`,
        `resume or replace ${runInfo.relativePath} and complete every applicable concern.`,
      ),
    );
  }

  try {
    const context = gitContext();
    if (context.inWorktree && run.startingCommit === null) {
      return configuration(
        `run startingCommit must be a full commit because the target project is in a git worktree`,
      );
    }
    if (!context.inWorktree && run.startingCommit !== null) {
      return configuration(
        `run startingCommit must be null because the target project is not in a git worktree`,
      );
    }
    if (context.inWorktree) {
      if (run.startingCommit !== context.head) {
        actionableResults.push(
          actionable(
            phase,
            `run is stale: starting commit ${run.startingCommit ?? "null"} does not match current HEAD ${context.head}.`,
            `rerun ${phase} QA at current HEAD ${context.head}.`,
          ),
        );
      }
    }
    const currentFingerprint = computeProjectFingerprint(context);
    if (run.worktreeFingerprint !== currentFingerprint) {
      actionableResults.push(
        actionable(
          phase,
          "project root worktree fingerprint changed and is stale.",
          `restore the reviewed project state, or rerun ${phase} QA.`,
        ),
      );
    }

    if (phase === "code") {
      if (context.inWorktree) {
        if (run.diffBase !== null) {
          if (resolveCommit(run.diffBaseCommit) !== run.diffBaseCommit) {
            return configuration(
              `run diffBaseCommit is not an existing commit: ${run.diffBaseCommit}`,
            );
          }
          const currentDiffBaseCommit = resolveCommit(run.diffBase);
          if (currentDiffBaseCommit === null) {
            actionableResults.push(
              actionable(
                phase,
                `diff base "${run.diffBase}" no longer resolves to a commit and is stale.`,
                `restore diff base "${run.diffBase}", or start a fresh code QA run with a valid diff base.`,
              ),
            );
          } else if (currentDiffBaseCommit !== run.diffBaseCommit) {
            actionableResults.push(
              actionable(
                phase,
                `diff base "${run.diffBase}" moved from ${run.diffBaseCommit} to ${currentDiffBaseCommit} and is stale.`,
                `start a fresh code QA run against the current "${run.diffBase}" commit.`,
              ),
            );
          }
        }
      } else if (run.diffBase !== null || run.diffBaseCommit !== null) {
        return configuration(`non-Git code runs cannot have a diff base`);
      }
    } else {
      const currentPlanFingerprint = computePlanFingerprint(validated.targetPath);
      if (run.planFingerprint !== currentPlanFingerprint) {
        actionableResults.push(
          actionable(
            phase,
            `plan document "${run.target}" fingerprint changed and is stale.`,
            `rerun plan QA against the current bytes of "${run.target}".`,
          ),
        );
      }
    }
  } catch (error) {
    return configuration(`evaluator execution fault: ${error.message}`);
  }

  return actionableResults.length > 0
    ? combine(actionableResults)
    : result(0, `QA gate [${phase}]: complete, contract-valid, and fresh.`);
}

function fingerprintCommand(target, extraArguments) {
  if (typeof target !== "string" || extraArguments.length > 0) {
    return configuration("usage: gate.sh fingerprint <target>");
  }
  try {
    const normalized = normalizeTargetInput(target);
    if (!statSync(normalized.path).isDirectory()) {
      return configuration("fingerprint target must be an existing code directory");
    }
    const context = gitContext();
    return result(
      0,
      context.inWorktree
        ? computeWorktreeFingerprint(normalized.normalized)
        : computeFilesystemFingerprint(normalized.normalized),
    );
  } catch (error) {
    return configuration(`fingerprint failed: ${error.message}`);
  }
}

function planFingerprintCommand(target, extraArguments) {
  if (typeof target !== "string" || extraArguments.length > 0) {
    return configuration("usage: gate.sh plan-fingerprint <target-file>");
  }
  try {
    const normalized = normalizeTargetInput(target);
    if (!statSync(normalized.path).isFile()) {
      return configuration(
        "plan-fingerprint target must be an existing plan file",
      );
    }
    return result(0, computePlanFingerprint(normalized.path));
  } catch (error) {
    return configuration(`plan fingerprint failed: ${error.message}`);
  }
}

function concernFingerprintCommand(raw, extraArguments) {
  if (typeof raw !== "string" || extraArguments.length > 0) {
    return configuration("usage: gate.sh concern-fingerprint '<concerns-json>'");
  }
  try {
    const concerns = JSON.parse(raw);
    validateStringArray(concerns, "concerns");
    const sorted = [...concerns].sort(compareCodeUnit);
    if (concerns.some((concern, index) => concern !== sorted[index])) {
      throw new Error("concerns must be sorted by ascending JS code-unit order");
    }
    return result(0, computeConcernFingerprint(concerns));
  } catch (error) {
    return configuration(`concern fingerprint failed: ${error.message}`);
  }
}

function utcTimestamp(date) {
  return date.toISOString().replace(/[-:]/g, "").slice(0, 15).replace("T", "-");
}

function parseProfilesArgument(raw, knownProfiles) {
  let profiles;
  try {
    profiles = JSON.parse(raw);
  } catch (error) {
    throw new Error(`profiles must be a JSON array: ${error.message}`);
  }
  validateRunProfiles(profiles, knownProfiles);
  return profiles;
}

function runCreateCommand(phase, target, profilesJson, extraArguments) {
  if (
    !["code", "plan"].includes(phase) ||
    typeof target !== "string" ||
    typeof profilesJson !== "string" ||
    extraArguments.length > 1
  ) {
    return configuration(
      "usage: gate.sh run-create <code|plan> <target> <profiles-json> [diff-base]",
    );
  }
  try {
    const normalized = normalizeTargetInput(target);
    if (
      (phase === "code" && !statSync(normalized.path).isDirectory()) ||
      (phase === "plan" && !statSync(normalized.path).isFile())
    ) {
      throw new Error(`${phase} target has the wrong file type`);
    }
    const diffBase = extraArguments[0] ?? null;
    if (phase === "plan" && diffBase !== null) {
      throw new Error("plan runs cannot have a diff base");
    }

    const knownProfiles = loadProfiles();
    const profiles = parseProfilesArgument(profilesJson, knownProfiles);
    const { applicable } = loadApplicableConcerns(phase, profiles, knownProfiles);
    const concerns = [...applicable.keys()];
    if (concerns.length === 0) throw new Error("no concerns apply to this run");

    const context = gitContext();
    if (!context.inWorktree && diffBase !== null) {
      throw new Error("diff-scoped code runs require a Git worktree");
    }
    if (context.inWorktree && phase === "code" && normalized.normalized !== ".") {
      const outside = changedWorktreePaths().filter(
        (path) => !pathIsInsideTarget(path, normalized.normalized),
      );
      if (outside.length > 0) {
        throw new Error(
          `uncommitted path outside target "${normalized.normalized}": ${outside[0]}; use target "." or isolate that work`,
        );
      }
    }
    const diffBaseCommit = diffBase === null ? null : resolveCommit(diffBase);
    if (diffBase !== null && diffBaseCommit === null) {
      throw new Error(`diff base does not resolve to a commit: ${diffBase}`);
    }

    const now = new Date();
    const iso = now.toISOString();
    const relativeRunPath = `qa/reports/${phase}/${utcTimestamp(now)}`;
    const runDirectory = join(root, relativeRunPath);
    mkdirSync(dirname(runDirectory), { recursive: true });
    mkdirSync(runDirectory);
    const run = {
      schemaVersion: 2,
      phase,
      target: normalized.normalized,
      profiles,
      concerns,
      diffBase,
      diffBaseCommit,
      startingCommit: context.inWorktree ? context.head : null,
      worktreeFingerprint: computeProjectFingerprint(context),
      planFingerprint:
        phase === "plan" ? computePlanFingerprint(normalized.path) : null,
      concernFingerprint: computeConcernFingerprint(concerns),
      timestamps: {
        createdAt: iso,
        startedAt: iso,
        updatedAt: iso,
        completedAt: null,
      },
      status: "running",
      perConcern: Object.fromEntries(
        concerns.map((concern) => [
          concern,
          {
            state: "pending",
            startedAt: null,
            completedAt: null,
            report: null,
            error: null,
          },
        ]),
      ),
    };
    const runInfo = { path: runDirectory, relativePath: relativeRunPath };
    validateRun(run, phase, runInfo);
    atomicWriteJson(join(runDirectory, "run.json"), run);
    return result(0, relativeRunPath);
  } catch (error) {
    return configuration(`run creation failed: ${error.message}`);
  }
}

function assertFreshRun(run, targetPath) {
  const context = gitContext();
  if ((context.inWorktree ? context.head : null) !== run.startingCommit) {
    throw new Error("run starting commit is stale");
  }
  if (
    computeProjectFingerprint(context) !== run.worktreeFingerprint
  ) {
    throw new Error("run worktree fingerprint is stale");
  }
  if (
    run.diffBase !== null &&
    resolveCommit(run.diffBase) !== run.diffBaseCommit
  ) {
    throw new Error("run diff base is stale");
  }
  if (
    run.phase === "plan" &&
    computePlanFingerprint(targetPath) !== run.planFingerprint
  ) {
    throw new Error("run plan fingerprint is stale");
  }
  if (computeConcernFingerprint(run.concerns) !== run.concernFingerprint) {
    throw new Error("run concern definitions are stale");
  }
}

function runTransitionCommand(runPath, concern, state, extraArguments) {
  if (
    typeof runPath !== "string" ||
    typeof concern !== "string" ||
    !["in_progress", "pass", "fail", "error"].includes(state) ||
    extraArguments.length > (state === "error" ? 1 : 0)
  ) {
    return configuration(
      "usage: gate.sh run-transition <run-directory> <concern> <in_progress|pass|fail|error> [error-message]",
    );
  }
  let lockDescriptor;
  let lockPath;
  try {
    const normalized = normalizeTargetInput(runPath);
    const match = normalized.normalized.match(
      /^qa\/reports\/(code|plan)\/(\d{8}-\d{6})$/,
    );
    if (!match || !statSync(normalized.path).isDirectory()) {
      throw new Error("run directory must be qa/reports/<phase>/<timestamp>");
    }
    const phase = match[1];
    const runInfo = { path: normalized.path, relativePath: normalized.normalized };
    lockPath = join(normalized.path, ".run-transition.lock");
    try {
      // ponytail: one lock per run; add stale-lock recovery only if crashes make it necessary.
      lockDescriptor = openSync(lockPath, "wx", 0o600);
      writeFileSync(lockDescriptor, `${process.pid}\n`);
      fsyncSync(lockDescriptor);
    } catch (error) {
      if (error.code === "EEXIST") {
        throw new Error("another run transition is active; retry after it finishes");
      }
      throw error;
    }
    const jsonPath = join(normalized.path, "run.json");
    assertRegularFile(jsonPath, "run.json", normalized.path);
    const run = JSON.parse(readFileSync(jsonPath, "utf8"));
    const validated = validateRun(run, phase, runInfo);
    const knownProfiles = loadProfiles();
    validateRunProfiles(run.profiles, knownProfiles);
    const { applicable } = loadApplicableConcerns(phase, run.profiles, knownProfiles);
    if (!applicable.has(concern) || !run.perConcern[concern]) {
      throw new Error(`concern is not part of this run: ${concern}`);
    }
    if (run.status !== "running") throw new Error("only running runs can transition");
    assertFreshRun(run, validated.targetPath);

    const entry = run.perConcern[concern];
    const now = new Date().toISOString();
    if (state === "in_progress") {
      if (!["pending", "in_progress", "error"].includes(entry.state)) {
        throw new Error(`cannot start concern from state ${entry.state}`);
      }
      Object.assign(entry, {
        state,
        startedAt: now,
        completedAt: null,
        report: null,
        error: null,
      });
      run.timestamps.updatedAt = now;
    } else if (state === "error") {
      const message = extraArguments[0];
      if (entry.state !== "in_progress" || !message) {
        throw new Error("error transition requires an in-progress concern and message");
      }
      entry.state = state;
      entry.error = message;
      run.timestamps.updatedAt = now;
    } else {
      if (entry.state !== "in_progress") {
        throw new Error(`${state} transition requires an in-progress concern`);
      }
      const reportPath = join(normalized.path, `${concern}.md`);
      assertRegularFile(reportPath, `report for concern "${concern}"`, normalized.path);
      const { data } = parseFrontmatter(reportPath);
      requireTimestamp(data["completed-at"], "report completed-at");
      if (Date.parse(data["completed-at"]) < Date.parse(run.timestamps.updatedAt)) {
        throw new Error("report completed-at precedes the current run state");
      }
      Object.assign(entry, {
        state,
        completedAt: data["completed-at"],
        report: `${concern}.md`,
        error: null,
      });
      run.timestamps.updatedAt = data["completed-at"];
    }

    if (
      run.concerns.every((slug) =>
        ["pass", "fail", "skipped"].includes(run.perConcern[slug].state),
      )
    ) {
      run.status = "completed";
      run.timestamps.completedAt = run.timestamps.updatedAt;
    }
    validateRun(run, phase, runInfo);
    if (state === "pass" || state === "fail") {
      const report = validateReport(
        join(normalized.path, `${concern}.md`),
        run,
        concern,
        runInfo,
        applicable.get(concern),
      );
      if (report.missing || report.identityMismatch) {
        throw new Error(report.identityMismatch ?? "report is missing");
      }
    }
    atomicWriteJson(jsonPath, run);
    return result(0, `${normalized.normalized} ${concern} ${state}`);
  } catch (error) {
    return configuration(`run transition failed: ${error.message}`);
  } finally {
    if (lockDescriptor !== undefined) {
      closeSync(lockDescriptor);
      unlinkSync(lockPath);
    }
  }
}

let finalResult;
try {
  if (!validModes.has(mode)) {
    finalResult = configuration(
      `invalid mode "${mode ?? ""}"; expected code, plan, all, fingerprint, plan-fingerprint, concern-fingerprint, run-create, or run-transition`,
    );
  } else if (mode === "fingerprint") {
    finalResult = fingerprintCommand(process.argv[3], process.argv.slice(4));
  } else if (mode === "plan-fingerprint") {
    finalResult = planFingerprintCommand(process.argv[3], process.argv.slice(4));
  } else if (mode === "concern-fingerprint") {
    finalResult = concernFingerprintCommand(
      process.argv[3],
      process.argv.slice(4),
    );
  } else if (mode === "run-create") {
    finalResult = runCreateCommand(
      process.argv[3],
      process.argv[4],
      process.argv[5],
      process.argv.slice(6),
    );
  } else if (mode === "run-transition") {
    finalResult = runTransitionCommand(
      process.argv[3],
      process.argv[4],
      process.argv[5],
      process.argv.slice(6),
    );
  } else {
    const phases = mode === "all" ? ["code", "plan"] : [mode];
    finalResult = combine(phases.map(evaluatePhase));
  }
} catch (error) {
  finalResult = configuration(`evaluator execution fault: ${error.message}`);
}

const output = finalResult.messages.join("\n");
if (output) {
  (finalResult.code === 0 ? process.stdout : process.stderr).write(`${output}\n`);
}
process.exit(finalResult.code);
