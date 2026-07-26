# Create concern mode

The user owns the convention; the agent makes it scoped, detectable, and
judgeable. Approval precedes repository edits. Evidence, not a plausible-looking
command, determines whether the approved draft is ready to write.

## Choose a template tier

| Tier | Template | Use when |
|---|---|---|
| Minimal | `../../templates/concern-minimal.md` | First concern, single language, grep or one local binary, code phase only |
| Full | `../../templates/concern-example.md` | Plan+code, multiple languages, or CI-grade tooling with full outcome contracts |

Default to **minimal** unless the user asks for plan-phase coverage, multiple
languages, or production-grade tool contracts. Offer to upgrade a proven
minimal concern to the full template later.

1. Capture the rule, why it matters in this project, and one or two known
   violations. If the outline contains two rules, propose separate concerns.
2. Compare `qa/concerns/*.md` and `references/catalogue.md`. Prefer amending an
   overlapping concern and reuse catalogue detection instead of inventing it.
3. Draft one decision at a time: slug and rule, tier/optional plan tier, phases,
   `applies` (`always` or names from `qa/profiles.json`), real scope and
   exclusions, language-specific inventory/detection, failure threshold, and
   plan questions (full tier only). Prefer `always` for cross-cutting rules; use
   paradigm profiles for workers/web/mobile/ui-only rules. Turn vague goals into
   observable judgment criteria and state any trade-off. Beside every command,
   draft the outcome fields required by the chosen template. Each fallback
   command needs its own complete outcome block.
4. Find a real conforming repository example and ask about legitimate
   exceptions.
5. Present the complete draft and ask for approval before editing
   `qa/concerns`. If declined, revise the draft only.
6. After draft approval, prove every proposed inventory, detection, and fallback
   command against the final scope without downloading tools and under its
   persisted timeout. For minimal tier, prove the single detection path and its
   documented exits; for full tier, prove each language block and fallback.
   Preserve exact commands and outcome semantics in the concern, not only in the
   session transcript. Apply `tool-outcomes.md`; repair noisy, slow, broken, or
   ambiguous procedures. If proof
   materially changes scope, semantics, threshold, or confidence, show the
   change and get renewed approval.
7. Write `qa/concerns/<slug>.md` from the chosen template, replacing every
   placeholder. Explain how to calibrate it with:

```text
qa-review-code <target> <slug>
```

A newly added concern affects only new runs. Never mutate a run's frozen
`concerns` list to include it. Do not add or revise concern definitions while
continuing an active run; start a new run after the approved edit so reports do
not mix concern versions. Do not enable hooks, CI, adapters, or gate enforcement
as part of concern creation.
