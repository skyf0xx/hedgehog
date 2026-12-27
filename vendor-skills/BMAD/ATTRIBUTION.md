# Attribution

This directory vendors a subset of [BMAD-METHOD](https://github.com/bmad-code-org/BMAD-METHOD)
(`bmad-code-org/BMAD-METHOD`), MIT-licensed. See `LICENSE` in this directory
for the full license text.

- **Source repo:** https://github.com/bmad-code-org/BMAD-METHOD
- **Vendored from:** two refs, by skill:
  - `core-skills/`: tag `v7.3.0`, commit `8ab4695d53138a554fb473030fd11cfb47c6dafc`
    (upstream `skills/core-tools/`, tests from `tests/core-tools/`)
  - `bmm-skills/plan/` and `scripts/`: tag `v6.12.4`, commit
    `bab9082c3e884e0d72c759bcd1a6d90bcc01be84` (upstream `src/bmm-skills/plan/`
    and `src/scripts/`)
- **Vendored on:** 2026-12-27
- **Module:** `bmm` (BMAD Method Module)

## What's vendored

Eight skills from BMAD-METHOD's planning shelf, plus the shared scripts
they depend on:

- `core-skills/bmad-forge-idea`
- `core-skills/bmad-brainstorming`
- `core-skills/bmad-advanced-elicitation`
- `core-skills/bmad-deep-recon`
- `bmm-skills/plan/bmad-product-brief`
- `bmm-skills/plan/bmad-prfaq`
- `bmm-skills/plan/bmad-prd`
- `bmm-skills/plan/bmad-ux`
- `scripts/resolve_customization.py`, called by every vendored skill, and
  `scripts/config_utils.py`, the module it imports
- `scripts/memlog.py`, called by the `plan/` skills

**Why two refs.** BMAD v7 has no standalone brief, PR-FAQ, PRD or UX
skill: personas write those documents through one engine
(`bmad-facilitate`) and a template library. Its initiative PRD holds no
per-feature requirements and leaves them to one further PRD per epic.
Hedgehog compiles the whole build graph from a single PRD's Glossary and
Features, so the `plan/` skills stay on `v6.12.4`, the last release that
carries them. The four `core-skills` exist in v7 under the same names and
follow its releases.

`bmad-forge-idea` is a persona-driven interrogation skill that
pressure-tests an idea before any artifact gets written, run ahead of
`bmad-brainstorming` as the shelf's first step. It carries its own
script, `scripts/resolve_personas.py`, vendored alongside it (not shared
— only this skill calls it). Its upstream counterpart `bmad-party-mode`
(the multi-agent roster it can optionally draw on) is not vendored, since
a real roster needs BMAD's own `bmm-skills/agents/bmad-agent-*` persona
skills too — a parallel system to Hedgehog's own `src/agents/`, out of
scope here. `bmad-forge-idea` degrades gracefully without it:
`resolve_personas.py` returns an empty roster and the skill falls back to
generating personas on the fly, which is its documented normal path, not
a degraded one.

Each skill directory carries its own templates, reference files, and
scripts as vendored, unmodified except where noted below.

`scripts/resolve_customization.py` resolves the project root by checking,
in order, the working directory, the script's own install path, and the
invoking skill's directory — preferring any ancestor holding `_bmad/`
over one merely holding `.git` at every depth — and warns on stderr when
a candidate root it didn't pick has an override the chosen root lacks.
This keeps a skill installed outside the target project (e.g. one that
would otherwise walk up to `~`) from landing on the wrong root and
silently missing the project's own override.

`core-skills/bmad-brainstorming/scripts/ideas.py` and
`core-skills/bmad-deep-recon/scripts/recon_kit.py` depend on PyYAML,
declared in each script's inline metadata, so `uv run` fetches it on first
use.

## What's stripped

BMAD-METHOD's own orchestration layer is not vendored and is removed from
every skill file that referenced it:

- Central config resolution (`resolve_config.py`, `_bmad/config.toml`,
  `_bmad/bmm/config.yaml`) — replaced with trivial defaults inline in
  each skill. `{active_initiative}` is always unset, so it drops out of
  every path. `config_utils.py` is not part of this strip:
  `resolve_customization.py` imports it.
- Offers to install or set up BMAD (`bmad` skill, `bmod.toml`), and
  upstream's `help/` pages.
- `bmad-party-mode` and `roster.py` (multi-agent roster) mentions and
  invocations.
- Chain-forward "common next skill" suggestions and `bmad-help` routing.
- Misroute-detection logic and offers pointing at non-vendored BMAD
  skills (`bmad-customize`, `bmad-distill`, `bmad-shard-pro`,
  `bmad-review`).

`{bmad-root}` is introduced as a convention across the vendored files,
meaning this directory (`vendor-skills/BMAD/`) — used to address the shared
scripts (`{bmad-root}/scripts/memlog.py`, etc.) without reaching outside
this vendored tree.

## Local changes (not upstream)

- `core-skills/bmad-brainstorming/customize.toml` and
  `core-skills/bmad-brainstorming/references/{mode-autonomous,finalize}.md`
  carry a `keepsake_format` workflow key (`"html"` default,
  `"markdown-only"` opt-out) not present upstream. Ideate-for-me mode
  auto-generates an HTML keepsake, which is unwanted work on a project
  whose deliverables are prose (skyf0xx/hedgehog#386).
- `doc_standards` in `bmad-deep-recon`, `bmad-prd`, `bmad-ux` and
  `bmad-product-brief` is a plain-text structure-then-prose directive.
  Upstream names `bmad-review`, which is not vendored.
- `core-skills/bmad-deep-recon/references/codebase.md` excludes
  `.hedgehog` from the inventory, where upstream excludes `_bmad`: it is
  the folder that holds planning material here.
- Test files sit in each skill's `scripts/tests/`, with their import path
  adjusted to match.
- `persistent_facts` in every vendored `customize.toml` that carries it
  (`bmad-forge-idea`, `bmad-brainstorming`, `bmad-product-brief`,
  `bmad-prfaq`, `bmad-prd`, `bmad-ux`) defaults to
  `["file:{project-root}/**/project-context.md"]`, not upstream's empty
  default. Upstream moved repo-wide context to a hand-maintained
  `AGENTS.md` loaded via `bmad-project-context`, a skill not vendored
  here; Hedgehog's planning intake instead relies on project context
  flowing into these skills automatically, so requiring a consuming
  project to discover and set an opt-in override just to keep that
  behavior would be a regression. A re-vendor pass must re-apply this
  non-empty default to the freshly-fetched `customize.toml` files rather
  than letting it silently reset to empty.

A re-vendor pass re-applies every entry in this list.

## Re-vendoring

Pinned deliberately. Re-vendoring against a newer BMAD-METHOD commit is a
manual act: repeat the fetch against the new ref, re-apply the strip step
above, re-apply "Local changes" above, and update this file's pinned
commit and date.
