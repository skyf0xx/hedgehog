# Planning intake for `adopted`

Opened by `planner` once Workflow step 2 detects adoption. Holds this core's "Per-core intake" entry and its single-core constraint.

## Per-core intake entry

- **adopted** — the description is about bringing Hedgehog's discipline
  to a codebase that already exists (Phase 0's outcome 4, detected at
  Workflow step 2). Run `hedgehog core record-adopted` first, on every
  visit — it puts `hedgehog-adopt` on disk and is idempotent — then route
  to `hedgehog-adopt`. It runs its own
  read-only intake and Confirm & Lock, writes `.hedgehog/core.yaml` and
  `.hedgehog/adoption.md`, adds the intents, runs `hedgehog plan`, and
  commits its own work. Never run `hedgehog-planning-intake`'s shelf
  here: the drivers it elicits (persistence, stack, deployment target)
  are settled facts of the existing repo. Bootstrap: no — there is no
  workspace to scaffold. New scope (change-work): `hedgehog-adopt`
  again, which sizes the request (a large or ambiguous one gets its own
  short clarifying pass) and commits it as `chore(planning): adopt
  change`. No BMAD archive exists on this core for a Re-entry pass to
  read.

## Constraint

- On adopted, never route toward converting the host repo's existing
  stack, structure, or conventions toward any shipped core's — not even
  as a suggestion. `hedgehog-adopt` designs `verify` commands and layer
  order around what the repo already uses; it doesn't propose Nx,
  Drizzle, or any other opinionated choice a shipped core would make.
