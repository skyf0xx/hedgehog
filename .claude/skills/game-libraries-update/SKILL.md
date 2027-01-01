---
name: game-libraries-update
description: Maintainer-only. Use when refreshing the library list in src/skills/game-libraries/SKILL.md — "update the game libraries", "check the game list", "is there a better library for X", or when the weekly Game libraries workflow fails. Not part of the Hedgehog discipline a consuming project copies; this only applies to the Hedgehog repo itself.
---

# Updating the game library list

`src/skills/game-libraries/SKILL.md` recommends one library per need. npm
moves under it, so the list is checked by a script and changed by judgment.

## 1. Run the check

`node scripts/check-game-libraries.mjs` reads the package names out of the
skill's tables. It fails on a package that is missing, deprecated, off the
license list, or three years without a release, and on Three.js add-ons that
don't install beside the newest `three`. `.github/workflows/game-libraries.yml`
runs it weekly.

| Result | Do |
|---|---|
| Add-ons don't install beside `three` | Usually an add-on a few days behind a `three` release: rerun in two weeks. Still failing after that: replace the add-on. |
| Deprecated or missing | Replace it, or point at its successor's name |
| License changed | Read the license. Remove it unless it allows free commercial use. |
| No release for three years | Open its issues. Replace it if it breaks on current browsers; add it to `SETTLED` in the script if it is small and finished. |

## 2. Look for better picks

Only when asked, or when replacing one. For the need in question, compare
candidates on license, last release, `three` or PixiJS peer range, and
whether it imports in Node (rules and simulation picks must). Install the
candidate beside the current picks before recommending it. A new pick has to
beat the current one on something a game would notice.

## 3. Re-check the traps

"Using the list" in the skill states facts that can change:

- The packages that throw when imported without a window: import each in
  Node.
- PixiJS needing `pixi.js/unsafe-eval`, and Rapier needing
  `'wasm-unsafe-eval'`, under a Content Security Policy.
- LYGIA's noncommercial license.

## 4. Land it

Edit the skill, run the script and `npm run check`, and release a patch
version (`CLAUDE.md`, "Releasing").
