## Re-entry pass — new scope on an existing project (full-stack-app, pwa-app, authored core)

Runs when `planner`'s Workflow step 2 finds intents already in the graph
on one of these cores: new scope entering play on a project that's
already been built or is mid-build. `planner`'s "Per-core intake" routes
new scope on every other core. Adding one module is not a reason to
re-interview a project from scratch, so **the BMAD shelf does not run
again** and `.hedgehog/BMAD/` is not rewritten — it's read as context.

This works because the graph is append-only by construction:
`hedgehog plan` only compiles intents still `proposed`/`planned`, and
skips any intent whose tasks already exist. Adding scope cannot disturb
work already done — completed tasks keep their `complete` status and
their commits.

1. **Read `.hedgehog/BMAD/` for context**, chiefly `02-brief.md` and
   `04-prd.md` — what this project is, and what its existing vocabulary
   calls things. Read `00-manifest.md` first for which of those the
   archive actually holds: on a compressed archive that's `04-prd.md` and
   the manifest's own record of the batched round, which carry the same
   two things this step needs (the product, and its vocabulary).
   Read-only. The new scope has to sit inside the same product and reuse
   its terms; you're extending a project, not starting a neighbouring
   one.
2. **Read the existing graph**: `hedgehog status` for what's built, and
   the existing intent ids for the vocabulary already in play. New scope
   names must not collide with an existing intent id.
3. **Elicit only what's new.** A short, scoped set of questions — not a
   full interview:
   - What is the new scope, in the project's own vocabulary?
   - Which entities/tables does it introduce? On full-stack-app and
     pwa-app each table is its own module, same rule as Phase 1.
   - What does it depend on that already exists? Each answer becomes a
     `--depends-on` onto an existing intent.
   - What has to be true for it to be done? Each answer becomes an
     `--acceptance` row.
   - Any cross-cutting rule scoped to this new module specifically? Each
     answer becomes a `--rule` row — same as Phase 1 step 3, asked here
     only if the new scope actually has one.

   Project-wide rules are not asked again. Take them from `04-prd.md` and
   the existing intents' `rule` rows (`.hedgehog/intents/*.json`), and add
   a `--rule` row for each one the new module's work could break.

   If the answers reveal this isn't new scope at all but a change to
   something already built, stop: that's the Correction Protocol, not an
   extension.
4. **Check whether any boolean trigger actually changed**
   (full-stack-app's Add-ons, or pwa-app's sync/remote-entities). Usually
   none has. Only if the new scope genuinely introduces one — the
   first accounts in a project that had none, the first long-running job,
   the first shared device on a pwa-app project, the first entity that
   must be server-authoritative —
   edit `.hedgehog/addons.yaml`, and say plainly that turning a boolean on
   after bootstrap needs its Bootstrap step run before anything depends on
   it. Never rewrite root `CLAUDE.md`'s `{{PROJECT_NAME}}`/
   `{{PROJECT_SUMMARY}}` placeholders here; they describe the project,
   which hasn't changed.
5. **Run Confirm & Lock (extension)** below.
6. **Write the new intents** via `hedgehog intent add`, one call per new
   module, then run **`hedgehog plan`**. Never re-add or edit an intent
   already in the graph. `plan` reports one compiled line per new intent
   and nothing else — intents already built are `active`/`complete`, so
   `plan` never even reads them. If it reports compiling something you
   didn't just add, stop: an existing intent was edited by mistake.
7. **Show `hedgehog status` in full.**
8. **Commit the pass** per `planner`'s Workflow step 8, then hand to this
   core's loop skill; `hedgehog next` emits the first task of the new
   work.

**Dependency direction is forward only.** A new intent may depend on an
existing one — the edge lands on that intent's last layer, so the new
chain is ready immediately when the upstream module is already complete.
An existing intent can never be made to depend on a new one: those edges
are written when the depending intent compiles, and that already
happened. If new scope genuinely needs to sit *underneath* something
already built, that's a Correction Protocol case, not a re-entry.

### Confirm & Lock (extension)

Same hard stop as the first-run stage above — show in full, not
condensed, and wait for an explicit go-ahead before writing anything.
Show:

- Each **new** intent about to be added: `id`, `goal`, `outcome`, its
  `requirements`, and its `depends_on` list — naming which existing
  modules those dependencies point at.
- The existing intents, named, stated explicitly as untouched.
- Any add-on change from step 4, or "no add-on triggers changed."

State plainly, before it happens: this adds the intents above via
`hedgehog intent add`, then compiles them with `hedgehog plan` — existing
work is untouched (`plan` skips intents already compiled, every
`complete` task keeps its status), and the build resumes at the first
task of the new scope.
