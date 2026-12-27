---
name: bmad-revendor
description: Maintainer-only. Use when re-vendoring vendor-skills/BMAD/ against a newer BMAD-METHOD commit — "update BMAD", "re-vendor BMAD", "bump the BMAD pin". Not part of the Hedgehog discipline a consuming project copies; this only applies to the Hedgehog repo itself.
---

# Re-vendoring BMAD-METHOD

`vendor-skills/BMAD/` is a pinned, manually-updated vendor copy of eight skills
from `bmad-code-org/BMAD-METHOD`'s `bmm` module (see
`vendor-skills/BMAD/ATTRIBUTION.md` for the current pin). It is never
auto-updated — re-vendoring is a deliberate act, run only when this
skill is invoked by name or the user explicitly asks to update BMAD.

## What's vendored, and why these specific paths

Eight skill directories from two upstream refs, plus the shared scripts
they depend on. `ATTRIBUTION.md` holds both pins and the reason for the
split.

From the newest v7 release, `skills/core-tools/` upstream, vendored into
`core-skills/`:

- `bmad-forge-idea` — pressure-tests an idea before any artifact gets
  written; runs first in the shelf. Carries its own script,
  `resolve_personas.py`.
- `bmad-brainstorming`
- `bmad-deep-recon`
- `bmad-advanced-elicitation`

Their tests live upstream in `tests/core-tools/<skill>/` and are vendored
into each skill's `scripts/tests/`. `bmod.toml` and `help/` are not
vendored.

From `v6.12.4`, the last release that carries them, vendored into
`bmm-skills/plan/` and `scripts/`:

- `src/bmm-skills/plan/{bmad-product-brief,bmad-prfaq,bmad-prd,bmad-ux}`
- `src/scripts/resolve_customization.py`, `src/scripts/config_utils.py`
  (the resolver imports it) and `src/scripts/memlog.py`

The v6 pin moves only if upstream ships another v6 release. Replacing the
`plan/` skills with v7's `bmad-facilitate` engine and templates changes
the PRD's shape, so it needs a matching rewrite of the mining table in
`hedgehog-planning-intake` and of every core that reads
`.hedgehog/BMAD/`. Raise it with the user first.

If a skill is ever unreleased, pin to `main` at a specific commit SHA
instead of silently dropping it.

Not vendored, deliberately: `bmad-party-mode` (BMAD-METHOD's multi-agent
roster skill) and the `bmm-skills/agents/bmad-agent-*` persona skills it
needs for a real roster. `bmad-forge-idea` can optionally draw on
party-mode's roster but degrades gracefully without it — its
`resolve_personas.py` returns an empty roster and the skill falls back to
generating personas on the fly, which is its documented normal path.
Vendoring party-mode for real would mean also vendoring the five
`bmad-agent-*` skills, a parallel persona system to Hedgehog's own
`src/agents/` that's out of scope for the planning shelf. Don't add it
without raising this tradeoff to the user again.

## Procedure

1. **Find the ref to vendor against.** `gh release list -R
   bmad-code-org/BMAD-METHOD`. Read the release notes for a skill that was
   renamed, split or retired before fetching anything.

2. **Clone upstream at that tag** into a scratch directory and diff the
   four `core-tools` skills against the current pin, to see what is new,
   removed or moved before overwriting.

3. **Copy each skill whole**, replacing its vendored directory so that a
   file removed upstream does not linger. Copy `LICENSE` from the repo
   root too.

4. **Re-apply the strip pass.** Every vendored `SKILL.md` and its
   `references/*.md` files have BMAD's own orchestration layer removed —
   this doesn't survive a raw re-fetch and must be redone by hand each
   time:
   - Offers to install or set up BMAD (the `bmad` skill, `bmod.toml`) —
     remove.
   - Central config resolution (`_bmad/scripts/resolve_config.py`,
     `_bmad/config.toml`, `_bmad/bmm/config.yaml`) — not vendored;
     replace with trivial inline defaults for `{user_name}`,
     `{communication_language}` (English), `{date}` (today),
     `{project_name}`. `{active_initiative}` is always unset.
   - `_bmad/scripts/resolve_customization.py` and
     `_bmad/scripts/memlog.py` calls — these ARE vendored (in
     `vendor-skills/BMAD/scripts/`); rewrite their paths to
     `{bmad-root}/scripts/<name>.py`, where `{bmad-root}` is defined once
     per file (in a "Conventions" section) as the vendored `vendor-skills/BMAD/`
     root.
   - `bmad-party-mode` mentions/invocations — remove (not vendored).
   - Chain-forward "common next skill" suggestions, `bmad-help`
     references, and misroute-detection pointing at non-vendored BMAD
     skills — remove. Control returns to Hedgehog's `planner` after each
     skill, not to BMAD's own routing.
   - Keep `bmad-advanced-elicitation` invocations — it IS vendored.
   - **Re-apply every entry under `ATTRIBUTION.md`'s "Local changes
     (not upstream)" section** to the freshly-fetched files — a raw
     re-fetch overwrites them silently otherwise, and a hand-patch that
     isn't re-applied is worse than one that was never made.
   - Verify when done:
     ```bash
     cd vendor-skills/BMAD && grep -rn "_bmad/\|resolve_config\.py\|party-mode\|party_mode\|bmad-help\|bmad-customize\|bmad-distill\|bmad-shard\|bmad-review\|bmod.toml\|common next\|scan for misroute" --include="*.md" .
     ```
     Zero matches is the bar. Read each match before deciding it's really
     orchestration — don't blind-strip a line that happens to contain one
     of these words for an unrelated reason.

5. **Verify self-containment.** Every vendored Python script must compile
   and its own test suite must pass, standalone, from inside
   `vendor-skills/BMAD/`:
   ```bash
   cd vendor-skills/BMAD
   for f in $(find . -name "*.py" -not -path "*/tests/*"); do python3 -c "import py_compile; py_compile.compile('$f', doraise=True)"; done
   uv run --with pytest --with pyyaml python3 -m pytest scripts/tests/ core-skills/*/scripts/tests/ -q
   ```
   Then run `npm run check` from the repo root: it resolves an override
   through every vendored skill, which catches a shared script whose import
   was stripped.
   Also confirm no vendored file references an absolute path outside
   `vendor-skills/BMAD/` or a project path from the machine that did the
   vendoring.

6. **Update `vendor-skills/BMAD/ATTRIBUTION.md`**: new pinned ref (tag and commit
   SHA), new date, and a note if the vendored file set itself changed
   (a skill added/removed upstream, a shared script renamed, etc.).

7. **One commit**, `chore(bmad): re-vendor to <ref>` — the whole
   re-vendor pass is one unit of work, not split across the fetch and the
   strip pass.

## Constraints

- Never auto-run this on a schedule or "while you're in the area" — only
  on explicit request, same posture as a core package's own workspace
  regeneration.
- Never hand-patch a single vendored file to fix an upstream bug without
  also updating `ATTRIBUTION.md` — a silent local fork is worse than a
  stale pin, since nothing records that `vendor-skills/BMAD/` has diverged from
  what its own attribution claims.
- If BMAD-METHOD has restructured upstream (skill renamed, moved to a
  different module, split into multiple skills) since the last vendor
  pass, don't force a mechanical file-for-file replace — read the new
  shape and decide whether Hedgehog's list of eight skills still makes
  sense, or whether `src/agents/planner.md`'s shelf-invocation list
  (Section "Planning intake" in that file) itself needs updating to
  match. Surface this to the user rather than silently adapting.
