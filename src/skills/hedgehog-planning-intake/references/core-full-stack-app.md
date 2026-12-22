# Planning intake for `full-stack-app`

Opened by `planner` once Phase 0 picks `full-stack-app`. Holds this core's "Per-core intake" entry, its single-core decision and its single-core constraint.

## Per-core intake entry

- **`full-stack-app`** — first run: `hedgehog-planning-intake` in full
  (Phase 0, then Phase 1 mining `04-prd.md` into intents plus "The
  Add-ons decision" below), with this file's Workflow steps 6–8.
  Bootstrap: yes. New scope: `hedgehog-planning-intake`'s **Re-entry
  pass**.

## The Add-ons decision (full-stack-app only)

Auth, Queue, and Mobile are project-wide, one-time Bootstrap infra — not
a domain module and not a build-graph layer, so they don't become an
`intents` row or a `core.yaml` layer. Decide each independently while
mining `04-prd.md`:

- **Auth** — on if the PRD describes accounts, logins, or per-user/
  per-account data.
- **Queue** — on if at least one described operation is genuinely
  long-running, needs retries, or fans out.
- **Mobile** — on if the PRD explicitly wants a mobile app alongside or
  instead of web.

Infer first, gap-fill second — this is not a second full interview. For
any add-on the PRD leaves genuinely unresolved, ask the user directly:
"does this need user accounts/login, or is it just for you?", "is
anything here a background job, or is it all instant reads and writes?",
"web only, or mobile too?" A "no" is a resolved answer, not a gap. Never
default an add-on on or off without either a concrete trigger in the PRD
or a direct answer — an add-on left as a guess is the same mistake as an
unasked scope question. This gate holds identically on compressed intake,
for this decision and the pwa-app one below: it is the reason that mode
has a batched round of questions at all. Whatever the brief doesn't
concretely trigger goes into that round; nothing here is inferred from
silence because the user asked not to be asked.

Write the decision to `.hedgehog/addons.yaml`, one entry per add-on with
its on/off state and the one-line reason it landed there:

```yaml
auth:
  on: true
  reason: accounts/login in scope
queue:
  on: false
  reason: no long-running ops
mobile:
  on: false
  reason: not requested
```

This is the single stable field `bootstrap`, `reviewer`, and this core's
own bootstrap, loop, and build agents all read to decide whether an
add-on's infra belongs in this project — not any other file. Show it
in full at Confirm & Lock, alongside the intents about to be added. An
absent `.hedgehog/addons.yaml` reads as "never decided," not "decided
off" — those two are distinct and downstream checks treat them
differently. Written once at Phase 1; a later run (new scope entering
play) only edits it if new scope genuinely changes a trigger (e.g.
accounts get added where there were none).


## Constraint

- On full-stack-app, when in doubt between "one module" and "two
  modules" because the PRD's Glossary is fuzzy, prefer one table = one
  module literally, and let the schema step prove it right or wrong.
