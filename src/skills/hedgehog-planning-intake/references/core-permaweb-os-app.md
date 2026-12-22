# Planning intake for `permaweb-os-app`

Opened by `planner` once Phase 0 picks `permaweb-os-app`. Holds this core's "Per-core intake" entry. Also holds its archival-output rule.

## Per-core intake entry

- **`permaweb-os-app`** — first run: `hedgehog-permaweb-loop`'s
  Planning intake section, one intent per feature. It asks the user to
  choose the mechanical path or the BMAD path (`hedgehog-planning-intake`'s
  Phase 0 in full), checks the request against what arweave.net can do
  today, decides the app's shape (front end, process, or both) and each
  feature's kind with the user, and runs its own `hedgehog intent add`,
  `hedgehog plan`, and commit. Bootstrap: yes, on the first intake. New
  scope (another feature): that same Planning intake section again, then
  straight into the loop — not the Re-entry pass. Extending a built
  feature (new behavior in its existing files): `hedgehog intent add
  --extends <feature>`, then the loop, with no intake.

## Archival output

Intake runs once per request and may produce several feature intents. `hedgehog-permaweb-loop`'s Planning intake governs what its run archives.
