---
name: code-comment-discipline
description: Apply whenever writing or editing source code in any core's build agent (backend-eng, ui-builder, or equivalent). Governs whether a comment belongs, what it may say, and how it is worded. Default is no comment; a comment covers the non-obvious. Starts with the purpose, then the mechanism in execution order. States the current behavior and its reason; the code, the task, and the conversation behind the change stay out.
---

# Code Comment Discipline

Identifiers and structure explain what code does. A comment covers what
they leave out. Before writing one, try renaming a variable or function.

## When a comment belongs

- An outside constraint the call site hides: an undocumented API
  limit, a browser quirk, a platform requirement.
- An invariant that types and names leave implicit ("callers hold the lock").
- A workaround for a specific dependency bug, with enough detail to show
  when it can go.
- Behavior that looks like a mistake and is intentional.

## Structure

1. **Purpose.** One present-tense sentence with the code as subject:
   "Validates the transaction before signing."
2. **Mechanism, in execution order.** Each condition (version, branch,
   mode) gets its own sentence. Name the flag, API, or check in
   backticks, then its effect.
3. **Rationale next to its mechanism.** The reason for a check goes in the
   sentence that describes it.
4. **Lifetime or scope**, when it matters: when the behavior starts and
   ends.

## Length

A comment is as short as it can be while keeping the constraint. One line
fits most. A second sentence covers each extra condition, and a comment
passes three to four lines only for several distinct conditions. Every
sentence carries a fact the reader needs.

## Wording

- Use precise verbs: validates, rejects, persists, restores, resolves,
  dispatches, filters, verifies, expires, releases. "Handles" and "deals
  with" become the specific operation.
- Write in the present tense throughout.
- Use positive language: name the behavior that happens. "Android rejects
  the gesture" replaces "the tap does nothing"; "returns early" replaces
  "does nothing"; "the balance is hidden" replaces "shows no balance";
  "returns an empty list" replaces "returns no results"; "the key stays
  on the device" replaces "the key is never exposed". A negative stays
  when it states a constraint or security guarantee ("the token never
  reaches the log"). "Not X, but Y" becomes the statement of Y.
- Omit obvious consequences. "Android drops gestures that start beneath
  another window" replaces "...starts beneath another window, so Android
  drops it." State a cause when a reader would not infer it.
- Open with the behavior. Drop "This allows", "This makes sure", "It is
  worth noting", "In order to", and closing summaries such as "This
  ensures robust security". `pr-writing` lists further filler.
- Use plain words ("use", "before", "when") and keep established technical
  terms.
- Keep one explanation in one sentence. Rework chains of "which" clauses
  and consecutive sentences with the same subject.
- Include the conditions, edge cases, error behavior, and version
  differences that apply, and claim only what the code does.

Examples:

```java
// Callers hold `lock`; `flush` reads `pending` without synchronizing.
```

```java
/**
 * Drops touches that start beneath another app's window and reports
 * `touchBlocked`, protecting the displayed amount from overlay spoofing.
 * Android 10 and 11 also drop touches while a window partly covers the
 * sheet (`FLAG_WINDOW_IS_PARTIALLY_OBSCURED`). Active only while the
 * sheet is open.
 */
```

## Excluded from every comment

- The task, ticket, request, or conversation behind the change.
- History: "used to be", "changed from", "removed", "previously", "now we".
  A comment states the current state and its reason.
- Prose that repeats an identifier ("increments the counter" above
  `counter++`).

## Existing comments

Rewrite or delete a comment that breaks these rules when editing nearby.
