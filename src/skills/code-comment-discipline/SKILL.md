---
name: code-comment-discipline
description: Apply whenever writing or editing source code in any core's build agent (backend-eng, ui-builder, or equivalent). Governs whether a comment belongs, what it may say, and how it is worded. Default is no comment; a comment covers the non-obvious in one short sentence, using the sentence forms `pr-writing` owns. The code, the task, and the conversation behind the change stay out.
---

# Code Comment Discipline

Identifiers and structure explain what code does. A comment covers what
they leave out. Before writing one, try renaming a variable or function.

## When a comment belongs

- An outside constraint the call site hides: an undocumented API
  limit, a browser quirk, a platform requirement.
- An invariant that types and names leave implicit.
- A workaround for a specific dependency bug, naming the dependency so a
  reader can tell when it can go.
- Behavior that looks like a mistake and is intentional.

## Wording

A comment is one sentence in one of the forms in `pr-writing`'s "Sentence
forms" section, under the rules listed there. Read that section before
writing a comment.

- Forms 1 and 2 explain the code. Forms 4, 5 and 6 warn about it.
- Form 3 belongs to commits and PRs: "now" describes a change, and a
  comment describes current behavior.
- Two conditions that each need explaining get their own comment, each
  beside the line it describes.
- Use precise verbs: validates, rejects, persists, restores, resolves,
  expires, releases. "Handles" and "deals with" become the specific
  operation.
- Name the flag, API, or check in backticks.

```java
// `flush` will read stale entries if the caller releases `lock`.

// Drops covered touches to protect the amount from overlay spoofing.
```

## Excluded from every comment

- The task, ticket, request, or conversation behind the change.
- History: "used to be", "changed from", "removed", "previously", "now".
- Prose that repeats an identifier ("increments the counter" above
  `counter++`).

## Existing comments

Rewrite or delete a comment that breaks these rules when editing nearby.
