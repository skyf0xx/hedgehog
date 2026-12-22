# Planning intake for `landing-page`

Opened by `planner` once Phase 0 picks `landing-page`. Holds this core's "Per-core intake" entry and its single-core constraint.

## Per-core intake entry

- **`landing-page`** — first run: `hedgehog-landing-loop`'s planning-intake
  section. It runs `hedgehog-planning-intake`'s Phase 0 in full, mines
  the archive into a subject/audience/job statement at
  `.hedgehog/chain/00-brief.md`, and runs its own Confirm & Lock,
  `hedgehog intent add`, `hedgehog plan`, and commit. Bootstrap: yes. New
  scope: no Re-entry pass — this core has no module axis; see the
  landing-page constraint below.

## Constraint

- **On landing-page, new scope after the build is complete is governed by
  the subject statement, not by page or section count — and it is not
  routed to you.** This core has no module axis, so there's no intent for
  a later `planner` run to add: the single `landing` intent already
  compiles into the fixed five-phase chain. `.hedgehog/chain/00-brief.md`
  is the root every downstream phase's traceability audit walks back to,
  so the only question is whether it still holds:
  - **It holds** (a pricing section on a page whose subject is
    unchanged — the page still sells the same thing to the same audience
    for the same job): this is additive work inside the existing chain,
    handled by `hedgehog-landing-loop`'s Correction Protocol post-build
    entry, not by you.
  - **It doesn't hold** (a different product, a different audience, a
    different job): that's a new subject, and a new subject is a new
    landing-page project through your first run there — not an edit to
    this one's locked brief.

  If a request like this reaches you anyway, read `00-brief.md`, say
  which of the two it is, and route it correctly rather than absorbing
  it. Never rewrite the brief to accommodate new scope; that inverts the
  traceability the whole core rests on.
