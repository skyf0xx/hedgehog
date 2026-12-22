# Planning intake for `pwa-app`

Opened by `planner` once Phase 0 picks `pwa-app`. Holds this core's "Per-core intake" entry and its single-core decision.

The decision below is the `pwa-app` counterpart to `full-stack-app`'s Add-ons decision (`references/core-full-stack-app.md`).

## Per-core intake entry

- **`pwa-app`** — exactly as full-stack-app, with "The sync/
  remote-entities decision" below in place of the Add-ons decision in
  `references/core-full-stack-app.md`.
  Bootstrap: yes. New scope: the **Re-entry pass**.

## The sync/remote-entities decision (pwa-app only)

Two independent booleans, the `pwa-app` counterpart to full-stack-app's
Add-ons decision in `references/core-full-stack-app.md` — same mechanism (`.hedgehog/addons.yaml`, decided
once while mining `04-prd.md`, shown at Confirm & Lock), different
triggers, since this core has no Auth/Queue/Mobile infra to decide:

- **Sync** — on if the PRD describes more than one user or more than one
  device sharing the same data (a shared list, a two-person journal, a
  small team's board) — Dexie Cloud, wired by this core's bootstrap skill.
- **Remote entities** — on if the PRD names at least one entity a client
  must not be able to write to directly (a points balance, a reward
  ledger, anything server-arbitrated) — Supabase, wired the same way.
  This is a project-wide bootstrap decision (whether the Supabase client
  gets wired at all); *which* entities are generated `--remote` is a
  later, per-entity, build-time choice, not decided here.

Infer first, gap-fill second, same discipline as that decision:
"is this used by more than one person, or shared across your own
devices?" for sync, "is there any balance or record here a user
shouldn't be able to edit directly?" for remote entities. A "no" is a
resolved answer. Neither disqualifies `pwa-app` as the core — they only
decide what bootstrap wires.

```yaml
sync:
  on: true
  reason: shared list, two members
remote_entities:
  on: false
  reason: no server-authoritative entity in scope
```

A project can take either, both, or neither — independent booleans, same
as full-stack-app's Auth/Queue/Mobile trio.
