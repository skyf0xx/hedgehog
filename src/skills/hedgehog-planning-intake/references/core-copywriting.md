# Planning intake for `copywriting`

Opened by `planner` once Phase 0 picks `copywriting`. Holds this core's "Per-core intake" entry.

## Per-core intake entry

- **`copywriting`** — first run: `hedgehog-copywriting-loop`'s
  planning-intake section. It runs `hedgehog-planning-intake`'s Phase 0
  (the full shelf under that skill's "Full-shelf carve-out on
  copywriting", or compressed intake), mines the archive into a
  what/audience/register brief at `.hedgehog/copy/00-brief.md`, and runs
  its own Confirm & Lock, `hedgehog intent add`, `hedgehog plan`, and
  commit. Bootstrap: **no** — `init --copywriting` lands the whole
  workspace, `core.yaml` included, at install time, and this core ships
  no bootstrap skill; hand straight to `hedgehog-copywriting-loop`. New
  scope: none to route — each piece is its own run of that loop in a
  scratch directory deleted once the piece ships, so a new piece is a
  new first run.
