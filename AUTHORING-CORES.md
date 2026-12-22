# Authoring a core

A core is an npm package: a pre-built, pre-verified workspace plus the
agents, skills, and scaffold scripts that build it.

This repo (the engine) never contains a core's own workspace, agents, or
skills. Those live in the core's own repo and package, released
independently.

See [ARCHITECTURE.md](ARCHITECTURE.md) for how the engine resolves and
installs a core, and its per-core tables for what `full-stack-app`,
`pwa-app`, `landing-page`, `copywriting`, `deepseek-harness`, `hyperbeam-device`, `permaweb-os-app`, `authored`, and `adopted` each chose and why.

This doc is the package contract a new core must satisfy, plus the edits
in this repo that make it installable.

## Principle: generators over hand-authored output

When a core's workspace template needs a new piece of repeatable
boilerplate, prefer building or extending a generator over writing that
output by hand.

Generated output is cheaper, faster, and more consistent than an agent
authoring it freehand. Reach for an agent only for parts a generator
can't cover.

A generator costs more up front than one hand-written instance, but pays
that back across every future use.

`hedgehog-core-full-stack-app`'s `workspace/tools/generators/` (an Nx
generator per domain-module layer) is the running example to model new
scaffolding against.

## The package contract

At the package root:

- **`hedgehog-core.yaml`** — the manifest naming the core and where each
  contributed piece lives in the package. Parsed by
  [`src/registry/manifest.mjs`](src/registry/manifest.mjs), whose header
  comment is the authoritative field list:
  - `name` — matches this core's entry in `src/registry/cores.json`.
  - `template` — required. `template` names the file that
    fills the installed `CLAUDE.md` shell's core section
    (`CLAUDE.core.md`).
  - `workspace` — path to the scaffold (e.g. `workspace/`). Omitted by a
    core that scaffolds nothing (`authored`, `adopted`).
  - `workspace_managed` — optional list of paths inside `workspace` that
    the core owns rather than the project (e.g. `[tools, core.yaml]`):
    its generators, checks, and fixed layer sequence. `update` replaces
    each one in the project with the newest core release's copy (a
    directory is cleared first, so a removed file doesn't linger), so a
    fix to them reaches projects already built on the core. Everything
    else in the workspace becomes the project's at install and `update`
    never touches it. Name only paths a project's own build never edits;
    a change to them that needs a new dependency also needs the
    project's `package.json` changed by hand, so say so in the release.

  `init --core <name>` lands these pieces at install time. A project whose
  `init` named no core gets them from `hedgehog core install <name>`,
  which `bootstrap` runs for the core `planner` chose: the same agents,
  skills, vendored shelves and workspace, the `template` section filled
  into every installed host's instructions file, and the record `update`
  reads. `hedgehog core record-adopted` is its alias for `adopted`.
  - `agents`, `skills`, `vendor_skills` — lists naming `agents/<name>.md`,
    `skills/<name>/`, and `vendor-skills/<name>/` inside the package.
  - `engine` — a caret range over a three-part version (e.g. `"^5.0.0"`)
    stating the engine line this core's agents and skills target. A CLI
    *older* than that line refuses the core outright
    (`assertEngineSatisfies` in the same file) rather than landing a
    payload it can't drive. A CLI *newer* than it installs the core and
    prints the skew as an advisory: the engine carries every feature the
    core asks for, so a core one major behind still works while its own
    package catches up.
  - `selects_when` is **not** a manifest field — see below.

- **`core.yaml`** — the layer sequence and per-layer verify commands, in
  the shape `src/db/core.mjs` loads for an authored core. This turns the
  core's build order into something `hedgehog verify` can gate on
  mechanically, rather than a convention an agent is asked to follow.
  `hedgehog core check [path]` loads and lints one, and `hedgehog core
  show [--json]` prints the one a project resolves; a core's skills run
  these commands rather than importing engine modules by path, which a
  consuming project does not have.
  A layer may also carry `requires: [<binary>, ...]`, naming a system
  binary — Docker, Terraform, a database CLI — that its `verify` command
  needs beyond what the workspace's package manager installs. JS/TS
  toolchain binaries (vitest, tsc, eslint, nx, …) never need it. Checked
  by `hedgehog status` and `hedgehog verify`; see
  [`src/db/requires.mjs`](src/db/requires.mjs)'s header comment for the
  resolution semantics.
  Three more optional per-layer fields feed the task packet's LAYER SHAPE
  section (`src/db/next.mjs`): `tags: [<tag>, ...]` (the lint tags this
  layer's code carries), `depends_on_tags: [<tag>, ...]` (the tags it may
  import; `[]` marks a floor layer) and `scaffold: "<command>"` (the
  generator the layer starts from). `{module}` is filled in each. A
  top-level `layer_shape_note: "<text>"` closes every section, one line
  per `\n`. A layer that declares none of the three gets no section.
  An optional top-level `scope_hints:` list annotates out-of-scope paths
  at `hedgehog verify`. Each entry is `match: [<glob>, ...]` plus
  `hint: "<text>"`, checked in order, first match wins. Place it after
  the `layers:` block: an engine that does not know the key stops reading
  there, so the core still loads on it.

## The loop skill's dispatch step needs a fallback pointer

A core's own loop skill (`hedgehog-loop`, `hedgehog-dsh-loop`,
`hedgehog-landing-loop`, `hedgehog-authored-loop`, or the equivalent in a
new core) has exactly one step that dispatches a claimed packet to a
named subagent (`backend-eng`, `pwa-eng`, `harness-eng`, `landing-builder`,
`layer-eng`, or whatever this core's own build agent is called). That
subagent is installed by this same `init`/`update` call, in the same
session — and Claude Code (per `src/hosts/claude/DISPATCH.md`) registers
agents once, at session start, so a name-based dispatch immediately after
install reports the agent as not found even though its file exists on
disk. This is the default first-build experience, not an edge case: `init`
→ `planner` → `bootstrap` → the loop all naturally happen in one
continuous session.

Root CLAUDE.md already carries the explanation and the workaround (read
the agent's file directly rather than waiting for a session restart) via
`{{HOST_DISPATCH}}`. A core's loop skill doesn't need to restate that
explanation — it needs one sentence at its own dispatch step pointing
back to it, so an agent deep in loop execution doesn't have to
rediscover the fallback on its own or treat the failure as fatal. Model
the wording on the existing cores' loop skills: *"If a dispatch by name
reports the agent as not found — expected right after `init`/`update`
installed it this same session — see root CLAUDE.md's 'Delegating on
this host' note rather than treating it as fatal."*

## Testing a core before it's published

`fetchCore` (`src/registry/fetch.mjs`) normally resolves a core package
from the public npm registry via `npm pack <package>@<version>`. Set
`HEDGEHOG_CORE_SOURCE` to a local directory and it resolves
`<dir>/hedgehog-core-<name>` (falling back to `<dir>/<package-basename>`) instead — a local checkout, unpublished —
which is how a core is exercised end to end before `npm publish` ever
runs.

This still requires a `src/registry/cores.json` entry, since that's the
only thing `init`'s core menu and `plan()` read to find the package name,
version, and flag in the first place — `fetchCore` needs an `entry` to
call `packSpec` on. Add one **temporarily, uncommitted**:

1. In this repo, add a normal-looking entry to `cores.json` — `name`,
   `flag`, `package` (must match the local checkout's own
   `package.json` `name`), any `version` string (unchecked against the
   registry while `HEDGEHOG_CORE_SOURCE` is set), `repository`, and
   `selects_when`.
2. Run a real install against it, with the env var pointed at the
   parent directory of the core's local checkout (not the checkout
   itself):

   ```sh
   HEDGEHOG_CORE_SOURCE=/path/to/parent/dir \
     node bin/cli.mjs init --copywriting
   ```

   in a scratch project directory — never the `hedgehog` repo itself,
   which isn't a valid install target. `npm pack` runs against the
   local checkout's actual committed state, uncommitted edits included,
   so iterate by editing the core repo and re-running `init` (or
   `update`) with no publish step in between.
3. Undo step 1 before committing anything else in this repo:

   ```sh
   git checkout -- src/registry/cores.json
   ```

   (or `git diff src/registry/cores.json` first, if other legitimate
   changes to the file are staged alongside the temporary entry, and
   revert only the added lines by hand). `npm run check`'s registry
   check (`npm view <package> version` against the real registry) fails
   loudly on an entry for a package that was never published — the
   temporary entry must not survive to a commit or a CI run.

`HEDGEHOG_CORE_SOURCE` also works for `update`, so the same pattern
tests a version bump to an already-registered core before it's
published, not just a brand-new core's first install.

## Registering the core

Adding the package to the CLI's `init` menu is one entry in
[`src/registry/cores.json`](src/registry/cores.json): `name`, `package`,
`version` (the range `init` resolves, in the major-line form `"1.x"` or `"0.x"`), `flag` (the CLI install flag —
`null`/absent for `authored` and `adopted`, which planning chooses rather than a user
passing it at install time), `repository`, and `selects_when`.

Two optional fields change how `init` lands the core, and must be in the
registry because `init` acts on them before it fetches the package:

- `install_root: "scratch"` — `init` installs into a fresh temporary
  directory, never the invoking one, and `core install` refuses the core.
- `entry_skill: "<skill>"` — `init`'s next step points at that skill
  instead of `planner`. It must be one of the skills the core's manifest
  lists; `scripts/check.mjs` checks this.

`selects_when` is prose `planner` reads aloud in Phase 0 to choose a
core, before any core package is fetched. That's why it lives in the
registry entry and not the manifest: the registry is the only thing
`planner` has read at that point.

A `selects_when` key inside a core's own `hedgehog-core.yaml` is dropped
on parse and flagged by `scripts/check.mjs` — the registry entry is the
only copy anything reads.

Match the tone and grain of the existing entries in `cores.json`:
concrete signals from the project description, not abstract category
names, plus a call-out of the adjacent core it's most often confused
with.

## Keeping a shipped workspace current

A core that ships a pre-built `workspace/` owns the staleness of its own
dependencies — this repo has no visibility into any core's dependency
tree.

Add a scheduled workflow in the core's own repo that updates its
dependencies as a single reviewable PR. Gate it on that workspace's real
build/test/lint targets, not a stub, and have it open a PR for human
review rather than merge or publish on its own.

See "Keeping a shipped core's workspace current" in
[ARCHITECTURE.md](ARCHITECTURE.md) for the existing examples
(`full-stack-app`, `pwa-app`, `landing-page`, `copywriting`, `deepseek-harness`, `hyperbeam-device`, `permaweb-os-app`) and why each is shaped the
way it is.

## Splitting a large skill

A `SKILL.md` that serves two audiences at different frequencies — an
orchestrator's per-session loop, read whole and often, versus a build
agent's occasional lookup, read only for one named section — should split
along that line rather than ship as one file everyone loads in full. The
trigger is size, not a feel for "too long": review a `SKILL.md` against
this convention once it crosses roughly **15 KB**. That's well above the
largest single-purpose skill in this repo and comfortably above
`hedgehog-core-full-stack-app`'s `nx-workspace/SKILL.md`, which sits at
under 8 KB after already carrying out this split once.

**Shape**: `SKILL.md` keeps the orchestrator-facing content in full, plus
one pointer sentence at the exact point each rarely-needed section used
to occupy, naming the reference file and the situation that calls for
opening it. `hedgehog-core-full-stack-app`'s `nx-workspace/SKILL.md` is
the worked example — its "Affected Projects" section reads in full:

> If the user is asking about affected projects, read the [affected
> projects reference](references/AFFECTED.md) for detailed commands and
> examples.

`references/<topic>.md` holds the moved content, self-contained: a reader
who opens only that file, without having read `SKILL.md` first, must be
able to act on it. `nx-workspace/references/AFFECTED.md` fills that role
for the `nx affected` command family.

**Agent files.** The same bound and shape apply to an agent file (`agents/<name>.md`
loads whole whenever the agent runs). An agent has no `references/`
directory of its own: a section it moves out lives in the `references/` of
the skill that owns the procedure, since every host ships a skill's
directory. The agent keeps the heading (so citations still resolve) and
one pointer line under it naming the skill's reference file and when to
open it. A section that applies to one core goes in that core's own
reference file in that skill. `planner`'s per-core intake entries and
decisions live in `hedgehog-planning-intake`'s `references/core-<name>.md`,
opened after Phase 0 picks the core.

## Writing agent and skill guidance

An agent file or `SKILL.md` loads whole whenever it runs, so each line has
to earn its place. It says what a capable model cannot work out from the
repo, and what the CLI does not already enforce.

- **State intent, not prohibitions.** "Match the surrounding code's
  idiom" replaces a list of don'ts. Keep a prohibition only for a rare
  worst case that nothing else catches, with its reason.
- **Do not restate a CLI refusal.** When `claim`, `verify`, `gate`,
  `boundary`, `plan` or `core install` already refuses the
  wrong move, drop the instruction to avoid it. One clause saying what
  the CLI enforces and why is enough for an agent to read a refusal.
- **One owner per rule.** A rule lives in one agent or skill; others name
  it. The engine owns the loop, test-depth and review rule, Correction
  Protocol, Stop Condition, Friction log, commit format, comment
  discipline and code structure discipline. A core names these and never
  restates them. `npm run check` pins known duplications.
- **Examples only as exact templates.** Keep an example when the output
  must match it (a file format, a commit subject, a YAML shape) or when
  it carries a gotcha. Where one sentence of intent does the job, drop
  the example. In domain skills such as copywriting, the examples can be
  the knowledge itself.
- **Gotchas and domain knowledge.** What is specific to this stack, a
  pinned version or a host, and the reason behind a rule when the reason
  changes behavior, is what the model cannot derive. Write it down.
- **No emphatic framing.** Capitals, "IMPORTANT", "always remember" and
  hedges add length, not force.
- **Stay under ~15 KB.** Past it, split per "Splitting a large skill":
  branch-specific and core-specific text moves to `references/`, each
  file opened by a pointer line that states when to open it. This holds
  for agent files and skills alike.

## Authoring checklist

1. Write the core's package: `hedgehog-core.yaml`, `core.yaml`,
   `CLAUDE.core.md`, its `agents/`, `skills/`, optional
   `vendor-skills/`, and optional `workspace/`.
2. Slim the payload `CLAUDE.core.md` ships:
   - Wrap bootstrap-only content — a "run once" skill bullet, a
     `planner`/`bootstrap` roster entry, anything true only before the
     graph exists — in `<!-- hedgehog:bootstrap-only start/end -->`
     markers, stripped by `hedgehog shed`.
   - Before stating a fact in `CLAUDE.core.md`, check whether
     `formatPacket` (`src/db/next.mjs`) already delivers it in every
     dispatched task packet — ALLOWED SCOPE and the verify-gates-completion
     rule are already there and need no restatement.
   - If a section only applies under one selection within the core (a
     `type:`-gated format, an add-on), it must not ship unconditionally
     to every project on that core — name the mechanism that scopes it
     (`.hedgehog/addons.yaml`, a brief's `type:` field, or equivalent).
   - `hedgehog-core-full-stack-app`'s `CLAUDE.core.md` is the worked
     example for all three: its bootstrap skill bullet is
     bootstrap-only-wrapped, its "The agents" section names
     `backend-eng`/`front-end-eng` and their layers without restating
     `hedgehog-loop`'s claim/verify sequencing, and its add-on table
     scopes Auth/Queue/Mobile content to `.hedgehog/addons.yaml`'s
     per-project picks.
   - A loop skill's `SKILL.md` over ~15 KB should be reviewed against
     "Splitting a large skill" below.
3. If it ships a workspace, build its generators before hand-authoring
   any repeatable scaffolding, and add the dependency-update workflow
   described above.
4. In the loop skill's per-packet dispatch step, add the fallback pointer
   to root CLAUDE.md's "Delegating on this host" note described above.
5. Add the entry to `src/registry/cores.json`, including `selects_when`.
6. Review each agent and skill against "Writing agent and skill
   guidance".
7. Sweep the places that enumerate cores by hand rather than reading the
   registry — `CLAUDE.md` names the full list to update in the same PR.
8. Run `npm run check` — it asserts a manifest's `selects_when` isn't
   silently duplicating the registry's, among other structural checks.

## Auditing an existing core

Use this to check a core already in `src/registry/cores.json` still
satisfies the package contract above.

### `hedgehog-core.yaml`

- [ ] `name` matches the core's entry in `src/registry/cores.json`.
- [ ] `template` is present; `template` names a file that
      actually exists in the package and fills `CLAUDE.core.md`.
- [ ] `workspace` points at a real path, or is omitted (workspace-less
      cores only).
- [ ] Every name listed under `agents`, `skills`, `vendor_skills`
      resolves to an actual `agents/<name>.md`, `skills/<name>/`, or
      `vendor-skills/<name>/` in the package.
- [ ] `engine` is a caret range that actually reflects the engine
      features this core's agents/skills depend on.
- [ ] No `selects_when` key here (it belongs only in the registry entry
      — `scripts/check.mjs` flags a stray one, but it's worth eyeballing).

### `core.yaml`

- [ ] Layer sequence matches the build order the core's own agents and
      skills actually follow.
- [ ] Each layer's `verify` command is real and runnable, not a stub.
- [ ] `verify_radius` (when set wider than `scope`) and `exclusive: true`
      are declared on the layers that are actually join or integration
      points — this is also where the real test bar and the `reviewer`
      pass land (`hedgehog-authored-loop`'s "Test depth follows verify
      radius"), so the decision made here is the same one that sets test
      and review cadence, not a separate call to make later.
- [ ] Every `verify` command has been checked for a system binary beyond
      what the workspace's package manager installs (Docker, Terraform,
      a database CLI, a compiler toolchain), and any such binary is
      declared in that layer's `requires: [<binary>, ...]`.
      Confirm the exact binary name matches what the command invokes
      (e.g. `docker compose` needs `requires: [docker]`, not
      `docker-compose`).
- [ ] No `requires:` entries for ordinary JS/TS toolchain binaries
      (vitest, tsc, eslint, nx, …) — those don't belong there.
- [ ] If the workspace has lint-enforced import tags or per-layer
      generators, each layer declares `tags`, `depends_on_tags` and
      `scaffold` to match them, and `scope_hints` (after `layers:`)
      covers the workspace's package-shell and shared-config paths.

### `CLAUDE.core.md`

- [ ] Every "run once" or first-arrival-only bullet is wrapped in
      `<!-- hedgehog:bootstrap-only start/end -->` markers.
- [ ] "### The agents" names owners and doesn't restate their substance —
      model `hedgehog-core-landing-page`'s `CLAUDE.core.md` "### The
      agents" section: *"See `hedgehog-landing-loop` for exactly which
      agent owns which stage... that skill is the source, not restated
      here."* `hedgehog-core-full-stack-app`'s post-slimming
      `CLAUDE.core.md` is the fuller worked example — its "### The
      agents" section, bootstrap-only marker placement, and add-on table
      scoping all satisfy this checklist end to end.
- [ ] No fact stated here is also stated in this core's own
      `agents/*.md` or `skills/*/SKILL.md`, or already delivered by
      `formatPacket` (`src/db/next.mjs`).
- [ ] No content here applies to only a subset of projects on this core
      without a stated scoping mechanism.

### Loop skill

- [ ] The per-packet dispatch step points back to root CLAUDE.md's
      "Delegating on this host" note for the not-found-on-first-session
      case, per "The loop skill's dispatch step needs a fallback pointer"
      above.
- [ ] If `SKILL.md` is over ~15 KB, it's been reviewed against
      "Splitting a large skill" below.

### Agent and skill guidance

- [ ] No agent or skill instructs the agent to avoid a move a CLI command
      already refuses; at most one clause says what the CLI enforces.
- [ ] No rule the engine owns (loop, Correction Protocol, Stop Condition,
      Friction log, commit format, comment and structure discipline) is
      restated; each is named.
- [ ] Examples are exact templates or carry a gotcha; intent is stated in
      a sentence where that does the job.
- [ ] No emphatic framing (capitals, "IMPORTANT", "always remember").
- [ ] Every agent file and `SKILL.md` is under ~15 KB, with branch-specific
      text in `references/` behind a pointer line.

### `src/registry/cores.json` entry

- [ ] `repository` points at the core's actual current repo.
- [ ] `version` range still resolves to a published version of the
      package (`npm run check` catches a stale range against a major/
      minor bump — see CLAUDE.md's Releasing section).
- [ ] `selects_when` still reads as concrete signals from a project
      description, not abstract category names, and still calls out the
      adjacent core it's most often confused with.

### Workspace (if the core ships one)

- [ ] Repeatable scaffolding goes through a generator, not hand-authored
      per use.
- [ ] A scheduled dependency-update workflow exists in the core's own
      repo, gated on real build/test/lint targets, opening a PR rather
      than merging or publishing unattended.

### Cross-repo hygiene

- [ ] `npm run check` passes in this repo.
- [ ] If anything above changed, the places that enumerate cores by hand
      (`CLAUDE.md`, and the other files that repo's own CLAUDE.md names)
      were swept in the same PR.
