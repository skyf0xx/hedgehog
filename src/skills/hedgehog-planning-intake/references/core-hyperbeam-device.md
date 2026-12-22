# Planning intake for `hyperbeam-device`

Opened by `planner` once Phase 0 picks `hyperbeam-device`. Holds this core's "Per-core intake" entry. Also holds its archival-output rule.

## Per-core intake entry

- **`hyperbeam-device`** — first run: `hedgehog-hyperbeam-loop`'s
  Planning intake section, one intent per device. It asks the user to
  choose the mechanical path (name, goal, outcome per device) or the BMAD
  path (`hedgehog-planning-intake`'s Phase 0 in full), then decides how
  many devices the request needs and each one's pattern with the user,
  and runs its own `hedgehog intent add`, `hedgehog plan`, and commit.
  Bootstrap: yes, on the first intake. New scope (another device): that
  same Planning intake section again, then straight into the loop — not
  the Re-entry pass. Extending an existing device: `hedgehog intent add
  --extends <device>`.

## Archival output

Intake runs once per request and may produce several device intents. `hedgehog-hyperbeam-loop`'s Planning intake governs what its run archives.
