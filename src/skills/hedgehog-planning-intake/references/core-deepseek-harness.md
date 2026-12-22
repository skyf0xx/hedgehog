# Planning intake for `deepseek-harness`

Opened by `planner` once Phase 0 picks `deepseek-harness`. Holds this core's "Per-core intake" entry. Also holds its archival-output rule.

## Per-core intake entry

- **`deepseek-harness`** — first run: `hedgehog-dsh-loop`'s Planning
  intake section, one intent per plugin. It asks the user to choose the
  mechanical path (name, goal, outcome) or the BMAD path
  (`hedgehog-planning-intake`'s Phase 0 in full, mined into that one
  intent), then runs its own `hedgehog intent add`, `hedgehog plan`, and
  commit. The judgment is which plugin, named directly with the user.
  Bootstrap: yes, for the first plugin. New scope (another plugin): that
  same Planning intake section again, which runs once per plugin, then
  straight into the loop — not the Re-entry pass. Extending an existing
  plugin: `hedgehog intent add --extends <plugin>`.

## Archival output

Intake runs once per plugin and may run the BMAD path each time. `hedgehog-dsh-loop`'s Planning intake governs what each plugin's run archives.
