---
name: code-structure-discipline
description: Apply whenever writing or editing source code in any core's build agent (backend-eng, ui-builder, or equivalent). Governs reuse before new code, duplication, one responsibility per file, and when a file splits. Default is to reuse what exists and keep each file to one reason to change. Refactors stay inside the claimed task's scope.
---

# Code Structure Discipline

Generated code drifts toward hand-rolled helpers, copied logic, and files
that grow a new job each task. Check each point below before adding
substantial code.

## Reuse before writing

1. **The codebase.** Search for an existing function, hook, component, or
   pattern that does the job. Extend or call it.
2. **Installed dependencies.** Read the manifest (`package.json` or the
   stack's equivalent). A library already installed beats a new helper.
3. **A new dependency**, when the job is a solved problem (dates, parsing,
   validation, schema, queues, crypto). Prefer it to a hand-rolled version
   and name the choice with `hedgehog decision add`.
4. **A generator**, when the core ships one for the shape. Generated
   output beats freehand code.
5. **New code**, only when 1 to 4 fail.

## Duplication

Extract logic that exists in two places to one owner, and call it from
both. Two copies are a signal; a third is a defect. Similar-looking code
with different reasons to change stays separate.

## One responsibility per file

A file has one reason to change. Split it when any of these hold:

- Its description needs "and" ("reads balances and prices and activity").
- It needs section-divider comments to stay navigable.
- Its test file has unrelated `describe` blocks with non-overlapping setup.
- `git log` shows its top and bottom halves changing in different commits.
- Private helpers serve only one section.
- A view holds several independent state machines, or defines
  subcomponents with their own state.

A line count never triggers a split alone. Before adding a responsibility
to an existing file, ask whether it belongs in its own module. Split along
the core's layer and module layout; group by feature, colocate a unit with
its tests and types, and expose only what consumers need. Avoid one-file
folders and circular dependencies.

## No speculative abstraction

Build for the task's stated need. A shared helper, option, or layer waits
for a second real caller. Keep a few repeated lines when a shared version
reads worse.

## Preserve behavior

A restructure keeps public APIs and observable behavior. Run the layer's
verify command after it. Test depth follows the `hedgehog-orchestrating`
test-depth and review rule.

## Scope

Restructure only inside the claimed task's scope globs. A smell outside
them goes to `hedgehog debt add` when a later layer must work around it,
or to the Friction log otherwise, as `hedgehog-orchestrating` describes.
It does not become an edit. Remove dead code the task's own change
orphans.

Comments on moved or new code follow `code-comment-discipline`.
