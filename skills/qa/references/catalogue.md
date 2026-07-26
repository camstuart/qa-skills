# Concern catalogue

Common coding-agent failure modes, with the deterministic tool per language
where one exists. Init mode uses this as its menu: include only concerns and
language blocks relevant to the repo, verify tools are installed, fall back
to the grep alternative (and note the downgrade) where they aren't.

When generating concerns, set `applies: [always]` for cross-cutting rules and
profile names from `qa/profiles.json` (for example `workers`, `web`, `mobile`,
`ui`) for paradigm-specific rules. Use `languages` only to choose detection
blocks.

Tier rule of thumb: the more a tool pre-chews, the cheaper the model can be.

---

## fast tier — tool-backed, mechanical judgment · phases: [code]

### duplication
Copy-paste and near-duplicate blocks (agents re-derive instead of reusing).
- **all**: `./node_modules/.bin/jscpd --min-tokens 50 --reporters consoleFull <dirs>` (jscpd handles TS/JS, Go, Python)
- go alt: `golangci-lint run --disable-all -E dupl`
- py alt: `pylint --disable=all --enable=duplicate-code <pkg>`

### dead-code
Unused exports, symbols, and dependencies left behind by iterations.
- ts: `./node_modules/.bin/knip` (exports + deps) · fallback `./node_modules/.bin/ts-prune`
- go: `deadcode ./...` (golang.org/x/tools) + `golangci-lint run --disable-all -E unused,unparam` · deps: `go mod tidy -diff`
- py: `vulture <pkg>` + `ruff check --select F401,F841` · deps: `deptry .`

### type-discipline
Escape hatches that erode the type system.
- ts: `./node_modules/.bin/type-coverage --detail` + `grep -rnE '@ts-(ignore|expect-error)|: any\b|as any' --include='*.ts*' <dirs>`
- go: `grep -rnE 'interface\{\}|\bany\b|unsafe\.|reflect\.' --include='*.go' <dirs>` + `staticcheck ./...`
- py: `mypy --strict <pkg>` (or pyright) + `grep -rnE '# type: ignore|\bAny\b' --include='*.py' <dirs>`

### debug-leftovers
Print/log debugging, commented-out blocks, TODO accumulation.
- ts: `grep -rnE 'console\.(log|debug)|debugger' --include='*.ts*' <dirs>`
- go: `golangci-lint run --disable-all -E forbidigo` (configure fmt.Print*) · fallback `grep -rn 'fmt.Print' --include='*.go'`
- py: `ruff check --select T20` (print/pprint) + `grep -rn 'breakpoint()\|pdb' --include='*.py'`

### secrets-hygiene
Credentials, tokens, keys in the tree.
- **all**: `gitleaks detect --no-banner -v` (language-agnostic)

### vuln-and-license (optional; often better in CI than agent review)
- ts: `npm audit` / `./node_modules/.bin/license-checker --summary`
- go: `govulncheck ./...` / `go-licenses report ./...`
- py: `pip-audit` / `pip-licenses`

---

## standard tier — contextual judgment over an inventory · phases: [plan, code]

### design-system
UI built from the design system, not raw primitives. (See worked example.)
- ts: inventory DS exports; grep hex colours, raw controls, inline styles, magic spacing.
- Plan: does every proposed UI surface name an existing DS component/token? Any proposed new component overlapping an export?

### reuse
Existing helpers/components/services reused instead of reinvented.
- Inventory — ts: exported symbols of shared packages (`./node_modules/.bin/knip --include exports` or barrel greps); go: `go doc ./pkg/...` per shared module; py: `python -c "import pkg; print(dir(pkg))"` or module greps.
- Code: for each new helper in the diff, does an inventory item already cover it? Plan: for each proposed capability, name the existing module or justify the new one.

### dependency-discipline
No new dependency where stdlib or an existing dep suffices; licence-compatible.
- Detection: diff `package.json` / `go.mod` / `pyproject.toml` against base; per new dep, judgment + licence via the vuln-and-license commands above.
- Plan: does the design introduce dependencies? Each one justified against what's already in the tree?

### error-handling
No swallowed errors or silent fallbacks (a signature agent failure).
- ts: `grep -rnE 'catch\s*(\([^)]*\))?\s*\{\s*\}|\.catch\(\s*\(\)\s*=>' --include='*.ts*' <dirs>`
- go: `golangci-lint run --disable-all -E errcheck` (+ `grep -rn '_ = ' --include='*.go'` for deliberate discards to judge)
- py: `ruff check --select E722,BLE001` (bare/broad except) + grep `except.*:\s*pass`
- Judgment: fallback values returned on error without logging/propagation.

### test-integrity ("meaningful red")
Tests that can fail for the right reason; no weakening to go green.
- ts: `grep -rnE '\.(only|skip)\(|xit\(|xdescribe\(' --include='*.test.*' --include='*.spec.*' <dirs>`
- go: `grep -rn 't.Skip' --include='*_test.go' <dirs>`
- py: `grep -rnE '@pytest.mark.skip|pytest.skip\(|unittest.skip' --include='test_*.py' <dirs>`
- Diff-aware (all): in changed test files, were assertions removed or loosened while the code under test changed? Is the unit under test mocked?
- Optional deep check (expensive, spot-check only): mutation testing — Stryker (ts), go-mutesting (go), mutmut (py).

### stub-implementations
Placeholder returns, hardcoded fake data, deferred work presented as done.
- ts/py/go: `grep -rnE 'TODO|FIXME|not implemented|NotImplementedError|panic\("(TODO|not implemented)' <dirs>`
- Judgment: functions returning constants/empty collections where the spec requires computation; happy-path-only branches.

### boundaries
Imports respect the architecture's layers/module boundaries.
- ts: `./node_modules/.bin/depcruise --validate .dependency-cruiser.js <dirs>`
- go: `golangci-lint run --disable-all -E depguard` (rules in .golangci.yml) · alt: arch-go
- py: `lint-imports` (import-linter contracts in pyproject)
- Tool builds the graph and flags crossings; agent judges the grey edges. Plan: which layer does each proposed piece live in, and do its stated dependencies respect the direction?

---

## frontier tier — architectural judgment · phases: [plan] (+code where noted)

### overengineering
Speculative abstraction: config options, layers, generality nobody asked for.
- No tool. Plan: for each abstraction, which *current* requirement demands it? Code (diff): new interfaces/options with a single implementation/caller.

### architecture-consistency
New work follows the established patterns (e.g. offline-first sync flow, worker/service conventions) rather than inventing parallel ones.
- Inventory: the pattern exemplars (list canonical files). Boundaries tool output as supporting input. Plan + code judgment.

### spec-drift
Implementation matches the spec; spec updated where reality diverged.
- Detection: diff scope vs the change's spec/design doc; judgment. Plan phase: does the design contradict existing specs in `openspec/specs/`?
