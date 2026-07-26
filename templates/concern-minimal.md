---
concern: <slug>
tier: fast | standard | frontier
phases: [code]
applies: [always]
scope: ["<glob matching this repo>"]
exclude: []
languages: [<one language present in scope>]
failure-threshold: high
---

# <Concern title>

## Rule
<What must be true and why it matters here. One short paragraph a reviewer
with no history can apply consistently.>

## Scope
`applies` is `always` or profile names from `qa/profiles.json`. Files match the
globs above. Exclusions:
- <pattern> — <reason>

## Detection (code phase)
One language only. Prefer an existing repo binary or a focused grep. Tools
produce candidates; judge each in surrounding context.

- Executable/version: `<non-installing check, or "n/a (grep)">`
- Timeout: `<duration>`
- Success / no-findings / findings exits: `<codes and meaning>`
- Execution error: `<timeout, signal, malformed output, other exits>`
- Fallback: `none` (or one grep with the same five fields above)

```bash
<exact command>
```

Per candidate, check: <what to read to decide>.

## Examples
**Violation:**
```
<realistic bad example>
```
**Conforming (from this codebase):**
```
<path and snippet>
```

## Exceptions
- <exception> — <why allowed>

## Report
Write beside `run.json` using the QA skill `references/contracts.md` report
contract. Severity: **high** <...>; **medium** <...>; **low** <...>.

<!--
Upgrade path: when adding plan phase, more languages, or CI-grade tooling,
switch to templates/concern-example.md and fill every outcome-contract field.
-->
