# Planning intake for `authored`

Opened by `planner` once Phase 0 picks `authored`. Holds this core's "Per-core intake" entry.

## Per-core intake entry

- **authored** — first run: `hedgehog-planning-intake`'s Phase 0 (an
  architecture can't be designed off a one-line description; the drivers
  that decide it are what BMAD elicits), then `hedgehog-core-design`
  against that archive through its own Confirm & Lock — it names the
  system shape, picks the stack, derives the layers, decides the module
  axis, and writes `.hedgehog/core.yaml` and `.hedgehog/core-design.md`
  — then `hedgehog-planning-intake`'s Phase 1 mining against the designed
  layer sequence, with Workflow steps 6–8. Bootstrap: yes
  (`hedgehog-bootstrap-authored-core`), then `hedgehog-authored-loop` for
  every layer, via `layer-eng`. New scope: the **Re-entry pass**.
