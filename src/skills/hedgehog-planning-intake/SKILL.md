---
name: hedgehog-planning-intake
description: Use when `planner` runs first-run planning intake on a core whose intake opens with the vendored BMAD-METHOD shelf, or chooses compressed intake after a user asks not to be asked questions, or adds new scope to a full-stack-app, pwa-app, or authored project that already has intents (the Re-entry pass). Holds the shared shelf (Phase 0), its archive layout, compressed intake, and the PRD-to-intent mining (Phase 1). Invoked by `planner`, which decides the path; don't run standalone.
---

# Hedgehog Planning Intake

Turns a person's description of a problem into planning material, by
running the vendored BMAD-METHOD planning shelf (Phase 0) and mining its
output. `planner`'s "Per-core intake" names, for every core, which parts
of this skill run, which core skill mines the archive instead of Phase 1,
and where new scope goes later. This skill holds the fixed procedures;
the interpretive judgment (which Feature becomes which intent, Confirm &
Lock either way) belongs to `planner`.

## Phase 0 — BMAD elicitation (first run only)

Phase 0 and Phase 1 below are the **first run** — a project whose build
graph holds no intents yet. The shelf runs once per project: new scope
later goes where `planner`'s "Per-core intake" sends it (the **Re-entry
pass** at the end of this file, on the cores it covers), never through
the shelf again. deepseek-harness, hyperbeam-device and permaweb-os-app are the
exception: their intake can run the shelf once per plugin or per request, and
`hedgehog-dsh-loop`'s, `hedgehog-hyperbeam-loop`'s and `hedgehog-permaweb-loop`'s
Planning intake govern each run's archive.

Run Phase 0 in the session already talking to the user: its skills can
drop into Facilitator or Creative Partner mode, a live conversation a
subagent has no channel to hold.

Run `uv --version` first: every shelf skill shells out to `uv run
{bmad-root}/scripts/*.py`, so a missing `uv` would strand a run
mid-shelf. If it fails, stop before any BMAD skill and tell the user `uv`
is required and isn't on PATH
(https://docs.astral.sh/uv/getting-started/installation/); a reduced
shelf run is a silent behavior change.

State the BMAD attribution `planner`'s Phase 1 gives, then run the
vendored shelf in full sequence — on a first run there is no per-project
skip logic and no reduced default set:

1. `bmad-forge-idea` (`vendor-skills/BMAD/core-skills/bmad-forge-idea`) —
   pressure-test the idea through persona-driven interrogation before
   diverging on it; strengthens, rejects, or clarifies it, optionally
   leaving a hardened record as input to the skills below.
2. `bmad-brainstorming` (`vendor-skills/BMAD/core-skills/bmad-brainstorming`) —
   diverge on the idea before locking anything.
3. `bmad-deep-recon` (`vendor-skills/BMAD/core-skills/bmad-deep-recon`) —
   cited research on the idea that survived steps 1 and 2. It answers
   factual questions, so bring it the ones this product's documents will
   rest on: how large the reachable market is and who buys, what named
   competitors ship and charge, and what users of today's options
   complain about and work around. Drop any the project does not need.
4. `bmad-product-brief` (`vendor-skills/BMAD/bmm-skills/plan/bmad-product-brief`)
   — the product brief.
5. `bmad-prfaq` (`vendor-skills/BMAD/bmm-skills/plan/bmad-prfaq`) — vets
   the idea press-release-style.
6. `bmad-prd` (`vendor-skills/BMAD/bmm-skills/plan/bmad-prd`) — the
   PRD, including its Glossary (entities, relationships, cardinality).
7. `bmad-ux` (`vendor-skills/BMAD/bmm-skills/plan/bmad-ux`) — the UX
   spec, `DESIGN.md` + `EXPERIENCE.md`.

Hand the research report to steps 4 to 6 as a source document, so their
market, competitor and user claims cite it.

Any skill may itself invoke `bmad-advanced-elicitation`
(`vendor-skills/BMAD/core-skills/bmad-advanced-elicitation`) at its own pause
points — that's expected, let it run.

**Full-shelf carve-out on copywriting.** This core has no module axis —
`hedgehog-copywriting-loop`'s mining step (in its planning-intake
section) draws only from `02-brief.md` and `03-prfaq.md`, never
`04-prd.md` or `05-ux-spec/`. On a full run, stop the shelf after
`bmad-prfaq` (step 5), run `bmad-deep-recon` (step 3) only where the
piece genuinely needs market/competitive/user-voice research, and skip
`bmad-prd` and `bmad-ux` entirely. Neither has a module axis, a UI
surface, or anything else to attach to on this core, so running them
produces planning artifacts nothing downstream reads. `00-manifest.md`
names `bmad-prd` and `bmad-ux` as not-run, the same as any other skipped
step on this shelf.

Write each skill's output to `.hedgehog/BMAD/`, per the fixed layout:

```
.hedgehog/BMAD/
  00-manifest.md        # attribution + pinned version + date + which skills ran
  01-brainstorming.md
  02-brief.md
  03-prfaq.md
  04-prd.md
  05-ux-spec/
    DESIGN.md
    EXPERIENCE.md
  06-research.md
```

Every file/folder carries a one-line attribution header. `00-manifest.md`
states the source repo, pinned version (`vendor-skills/BMAD/ATTRIBUTION.md` has
the pinned commit), date, which intake mode ran (`full`, above, or
`compressed`, below), and which skills ran.

### Compressed intake (full-stack-app, pwa-app, authored core, copywriting)

Open `references/compressed-intake.md` when the user has chosen compressed intake after `planner` named the conflict with Phase 0's live elicitation. It holds the mode's procedure, what its round covers per core, and the archive it writes.

### Who reads the archive

`.hedgehog/BMAD/` is archival and immutable once written, on every core.
Its readers are exactly these:

- the mining pass, once, right after the shelf completes — Phase 1 below,
  or the core skill that replaces it (`hedgehog-landing-loop`,
  `hedgehog-copywriting-loop`, `hedgehog-dsh-loop`'s BMAD path);
- `hedgehog-core-design`, on an authored core, before Phase 1;
- `ux-planner` (full-stack-app), which reads `05-ux-spec/` once per
  module;
- `landing-builder` (landing-page), which reads `04-prd.md`'s
  Features/FRs and `05-ux-spec/` at the stages its own file names;
- `landing-copywriter` (landing-page), which reads `04-prd.md`'s
  Hero/Core Claim feature at Stage 4, where it exists;
- the Re-entry pass below, as context for new scope.

No core loop's day-to-day operation, no bootstrap skill, and no
`reviewer` read it.

## Phase 1 — Mining (full-stack-app, pwa-app, authored core)

Read `.hedgehog/BMAD/04-prd.md` only — §3 Glossary, §4 Features, and its
project-wide rules (the Cross-Cutting NFRs and Constraints and Guardrails
sections, where the PRD has them).
Brainstorming, brief, PR-FAQ, and deep-recon existed to produce a good
PRD and are not read again here, and the UX spec is read later by its
own readers (above), not by this mining pass. This is the same read on
either intake mode — a compressed archive writes those sections
directly, so mining has its documented source whichever mode ran.
Mining is mechanical: one graph row per PRD element, per this table:

| PRD element | Graph row |
| --- | --- |
| §4 Feature | one `intents` row — the feature's description already reads as `goal` + `outcome` |
| FR "Consequences (testable)" item | `requirements` row, `kind='acceptance'` |
| Feature-specific NFR / cross-cutting rule | `requirements` row, `kind='rule'` |
| Project-wide NFR or constraint | one `requirements` row, `kind='rule'`, on every intent it binds |
| §3 Glossary relationship/cardinality | `intent_dependencies` row (the referencing feature's intent depends on the referenced feature's intent) |

Procedure:

1. **Walk §4 Features top to bottom.** For each Feature, that's one
   intent: `id` a short kebab-case slug of the Feature's name, `goal` and
   `outcome` drawn directly from the Feature's description (split the
   description across the two if it names both the capability and the
   result; otherwise the same sentence can serve both).

   On a module-axis core (`full-stack-app`, `pwa-app`, and any authored
   core whose
   layers scope by `{module}`), **name the id plural** — `tasks`, not
   `task`; `order-items`, not `order-item`. The id is substituted as
   `{module}` into every layer's scope glob and verify command, and the
   generators each layer's packet names take the module plural, so a
   singular id compiles a graph scoped to a directory the generator will
   never write. This is the moment that choice is cheapest: it is one
   string here, and a Correction Protocol case across every compiled task
   three layers later. `hedgehog intent add` and `hedgehog plan` both
   report an id that looks singular — `plan` for as long as none of that
   intent's tasks has been started, since every route into the graph
   (`--file`, a hand-written intent file, `db rebuild`) converges there.
   Both are advisory: `billing` and `search` are legitimately singular, so
   read the report and decide, rather than renaming on sight.
2. **Walk that Feature's FRs.** Each FR's "Consequences (testable)" list
   items become that intent's `requirements` with `kind='acceptance'`,
   one per item, verbatim or lightly tightened — no rephrasing that
   changes what's being tested. One row states one observable result with
   its actor and its trigger: *"When a member cancels a booking, the
   system releases the slot."* Split an item that joins two results. A
   word nobody can check ("fast", "gracefully", "intuitive") needs the
   user's number or behavior at Confirm & Lock.

   Then look for the failure path: what the system does on invalid input,
   a refused permission, a conflict, or an unavailable dependency. Where
   the PRD states it, write it as its own row (*"If the slot is already
   taken, then the system rejects the booking and names the conflict."*).
   Where the PRD is silent and a builder would have to guess, list it as
   an open question at Confirm & Lock.
3. **Collect the rules.** An NFR or cross-cutting rule scoped to that
   Feature is a `requirements` row with `kind='rule'` on its intent. A
   project-wide one with no single owning Feature ("personal data stays
   in the EU", "every amount is integer cents") goes, in the same words,
   on every intent whose work could break it: a task's packet carries
   only its own intent's requirements, so a rule left off an intent never
   reaches the agent building it.
4. **Walk §3 Glossary relationships and cardinality.** Each relationship
   between two entities that belong to different Features' intents
   becomes one `intent_dependencies` row: the intent for the entity
   holding the foreign key depends on the intent for the entity it
   references. A relationship entirely inside one Feature's entities
   produces no row — it's already the same intent.
5. **Run this core's boolean decision**, where it has one: the Add-ons
   decision in `references/core-full-stack-app.md` (full-stack-app) or
   the sync/remote-entities decision in `references/core-pwa-app.md`
   (pwa-app).
6. **Run Confirm & Lock** (below) before writing anything.
7. **Write each intent via `hedgehog intent add`** — one invocation per
   Feature: `--acceptance` per row from step 2, `--rule` per row from step
   3, `--depends-on` per row from step 4, or an equivalent `--file
   <path.json>` batch matching the same shape (`{ id, goal, outcome,
   rules, acceptance, depends_on, priority }`). This is Phase 1's only
   write to the build graph.
8. **Write `.hedgehog/addons.yaml`** with the decision from step 5, on a
   core that had one (full-stack-app, pwa-app). An authored core writes
   no `addons.yaml`.
9. **Fill root `CLAUDE.md`'s `{{PROJECT_NAME}}` and `{{PROJECT_SUMMARY}}`
   placeholders**, first run only, then delete the installer's HTML
   comment block at the top of that file. Leave every other line
   untouched.

`planner`'s Workflow steps 7–9 cover what follows: when `hedgehog plan`
runs, the commit, and the `bootstrap` handoff.

## Confirm & Lock (first run)

Everything through Phase 1 mining is provisional and cheap to change.
This stage is the last point before that stops being true, so it is a
hard stop.

🔒 **Confirm & Lock**. Show, in full, not condensed:

- Each intent about to be added: `id`, `goal`, `outcome`, its
  `requirements` (rule/acceptance), and its `depends_on` list.
- Each project-wide rule, and which intents carry it.
- What mining could not place: any FR, testable consequence, or
  project-wide rule in the PRD with no `requirements` row, and each open
  question from step 2. Show "none" when there are none. The user settles
  each one here: a row, a deliberate omission, or out of scope.
- This core's boolean decision, where it has one, each boolean
  explicitly on or off with the one-line reason (Auth / Queue / Mobile on
  full-stack-app; sync / remote entities on pwa-app).
- Which intake mode ran, and on a full run which BMAD skills ran — or,
  on a compressed run, what the batched round asked and what was inferred
  from the brief without asking. Either way, where the output lives
  (`.hedgehog/BMAD/`).

Then state plainly what happens on confirmation, before it happens:

> This writes each intent above via `hedgehog intent add` and the
> decision above to `.hedgehog/addons.yaml`, then shows the compiled
> graph with `hedgehog status`. Phase A build (schema first) starts on
> the first ready task once that closes. Anything wrong or missing — say
> so now; it's a normal edit before this point, and a Correction Protocol
> entry after. Confirm to proceed, or tell me what to change.

Wait for an explicit go-ahead. A revision here is just another mining
pass — update the draft, re-run this stage, don't write anything until
the confirmation holds. Once confirmed, after every `hedgehog intent add`
call lands, run `hedgehog status` and show it in full as the graph's
confirmation view.

## Re-entry pass — new scope on an existing project (full-stack-app, pwa-app, authored core)

Open `references/re-entry-pass.md` when `planner`'s Workflow step 2 finds intents already in the graph on full-stack-app, pwa-app, or an authored core. It holds the pass and its Confirm & Lock (extension).
