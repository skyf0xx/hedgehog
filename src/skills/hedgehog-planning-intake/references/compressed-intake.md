### Compressed intake (full-stack-app, pwa-app, authored core, copywriting)

A user who opens with "just build it" — no clarifying questions — is
asking for something Phase 0's live elicitation can't give them.
`planner` surfaces that conflict rather than resolving it silently, and
**compressed intake is the defined path when the user chooses it**. It is
never the default and never offered as the easier option: it runs only
on an explicit choice, after the conflict has been named.

Compressed intake replaces the shelf with **one batched round of
questions covering only what can't be inferred from the user's brief**,
then writes a thinned archive at the same paths a full run uses. It
writes exactly the files this core's archive readers (see "Who reads the
archive" below) read, and nothing else: a file that isn't written is named as not-run in `00-manifest.md`,
never left as an empty placeholder. Everything else about intake is
unchanged — mining, Confirm & Lock, and any boolean gate all run exactly
as they do on a full run, against the archive this mode writes.

**What the round covers and what the archive holds, per core:**

- **full-stack-app, pwa-app, authored core** — what the round covers
  differs by core:
  - full-stack-app and pwa-app: the boolean decision. Auth, Queue, and
    Mobile (full-stack-app) or sync and remote entities (pwa-app) must
    each be *answered*, inferred from a concrete trigger in the user's
    brief or asked directly in that one round, per the gate in
    `references/core-full-stack-app.md`'s Add-ons decision. Compressed intake compresses BMAD's
    elicitation, never that gate.
  - authored core: there is no boolean decision. The round covers the
    drivers `hedgehog-core-design` designs from and the brief leaves
    open: the system shape, the ecosystem the target users already work
    in, the deployment target, and any hard constraint on stack or
    platform.

  All three write the same archive:

  ```
  .hedgehog/BMAD/
    00-manifest.md        # mode: compressed, date, what the batched round covered
    04-prd.md             # §3 Glossary, §4 Features, and any project-wide rule, mined from the brief
    05-ux-spec/
      EXPERIENCE.md       # flows and behaviour, where the brief states them
  ```

  - **`04-prd.md`** carries the load: Phase 1 below reads §3 Glossary and
    §4 Features, plus a Cross-Cutting NFRs section where the brief states
    a project-wide rule, so compressed intake writes exactly those,
    derived from the brief plus the batched answers, in the shape that
    mining table expects. Not a full BMAD PRD — the minimum shape Phase 1
    can walk.
  - **`05-ux-spec/EXPERIENCE.md`** only where the brief actually states
    flows or behaviour ("a list you can filter", "mark done inline"). No
    `DESIGN.md`: visual identity is what a compressed brief is least
    likely to state, and inventing one is exactly the improvisation this
    mode exists to prevent. `ux-planner` reads whichever of the two the
    archive holds, and treats an absent file as its cue to ask (see that
    agent).

  On an authored core, `hedgehog-core-design` reads this archive to pick
  a stack and derive layers. A compressed PRD is thinner input for that
  than a full shelf run, so say so plainly at that skill's own Confirm &
  Lock — the architecture is being designed from a brief rather than
  from elicited drivers, and that's the user's call to accept there.
- **copywriting** — the round covers exactly what
  `hedgehog-copywriting-loop`'s mining step needs and can't infer from
  the request: what's being written (the concrete piece), the audience,
  and the register — three questions, or fewer where the request already
  answers one. There is no boolean gate on this core. A short, low-stakes
  piece (a single UI microcopy string, a one-off product-announcement
  paragraph) is the case this mode fits. The archive:

  ```
  .hedgehog/BMAD/
    00-manifest.md   # mode: compressed, date, what the batched round asked
    02-brief.md      # what's being written + audience, from the brief + batched round
    03-prfaq.md      # register, from the brief + batched round
  ```

  That mining step reads these two files exactly as it does on a full
  run, so a thinned archive changes only how much material informed it.

Not available on landing-page: that core's whole chain is a traceability
audit rooted in a subject statement mined from BMAD's material, so
compressing the elicitation removes the thing the chain audits against.
A "just build it" landing-page request is a conflict to surface, not a
mode to switch into.

`00-manifest.md` states `mode: compressed`, the date, which files were
written and which weren't, what the batched round asked, and which
booleans were answered directly versus triggered by the brief. That
manifest is the single record of how this project was planned: **the
archive exists after intake whichever mode ran**, so an absent
`.hedgehog/BMAD/` means intake never ran (or ran on a path with no
archive: deepseek-harness's, hyperbeam-device's or permaweb-os-app's mechanical
path, adopted), not that a
compressed path was taken.
