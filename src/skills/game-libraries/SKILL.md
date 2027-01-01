---
name: game-libraries
description: Use when planning, designing, or building a game or a game-like feature on any core (2D, 3D, puzzle, arcade, multiplayer, canvas or WebGL scene), before choosing an engine or hand-writing physics, pathfinding, map generation, visual effects, sound, or touch controls. Lists the library to use for each need and the traps in each.
---

# Game Libraries

A shortlist for building a game without hand-writing solved problems. One
default per need. Take only the rows the game calls for, and depart from a
default for a named constraint. The list is the same wherever the game is
hosted; a core's own skills add what its platform changes. Package names
are npm names unless marked.

## Engine

| The game is | Use |
|---|---|
| 2D, default | `pixi.js` (renderer only; your code owns rules, input, and the loop) |
| 2D built on scenes, tilemaps, and cameras (platformer, top-down RPG) | `phaser` |
| 2D, tiny arcade or jam-sized | `littlejsengine` |
| 3D, default | `three` |
| 3D inside a React app | `@react-three/fiber` + `@react-three/drei` |
| 3D needing an engine's built-in GUI, inspector, and asset system | `@babylonjs/core`, or `playcanvas` |

## Rules and simulation

These run in Node, so their tests need no browser.

| Need | Default | Instead, when |
|---|---|---|
| Physics | `@dimforge/rapier2d-deterministic-compat`, `@dimforge/rapier3d-deterministic-compat` | plain overlap checks are enough → write them, no engine |
| Seeded randomness | `pure-rand` (import from its subpaths; it has no root export) | |
| Many entities with mixed behavior | `koota` | a few entity types → plain typed objects |
| Grid pathfinding, field of view, dungeon maps | `rot-js` | movement over a graph of waypoints → `ngraph.path` |
| 3D navigation mesh | `navcat` | |
| Terrain and noise | `simplex-noise`, given a seeded random function | |
| Tile-pattern map generation | `wavefunctioncollapse`, given a seeded random function (it defaults to `Math.random`) | |

## Look

| Need | Default | Instead, when |
|---|---|---|
| Bloom, depth of field, color grading (3D) | `postprocessing` | 2D → `pixi-filters` |
| Ambient occlusion (3D) | `n8ao` | |
| Particles and effects (3D) | `three.quarks` | a ready-made spell or explosion → copy the one effect from GitHub `00vchannel/00GameDevs-VFX-Library` (MIT) |
| Camera | `camera-controls` | |
| Raycasts against heavy meshes | `three-mesh-bvh` | |
| Trees | `@dgreenheck/ez-tree` | |
| Gaussian-splat scenes | `@sparkjsdev/spark` | |
| Large tilemaps (PixiJS) | `@pixi/tilemap` | |
| Menus, health bars, UI motion | `animejs` | |

Post-processing, lighting, and hit feedback (shake, flash, particles,
sound) do most of the work of making a game look finished. Plan them as
intents; a game that only draws correct state looks like a prototype.

## Input, sound, multiplayer, shipping

| Need | Default | Instead, when |
|---|---|---|
| Touch joystick | `nipplejs` | |
| Synthesized sound effects, no audio files | `zzfx` | |
| Music and recorded sound | `howler` | PixiJS → `@pixi/sound`; Phaser has its own |
| Multiplayer with an authoritative server | `colyseus` + `@colyseus/sdk` | casual play between trusted peers, no game server → `trystero`; turn-based → `boardgame.io` |
| Level editor | Tiled or LDtk (desktop apps), exporting JSON the game validates on load | |
| 3D model optimization | `@gltf-transform/cli` | |
| Live tuning panel, development only | `tweakpane` | |
| One self-contained HTML file | `vite-plugin-singlefile` | |
| App stores | `@capacitor/core` | |

## Size

Size is a cost, not a limit: pick the library the game needs. Show the
page first, then load the engine and assets with `import()` when the
player presses Play, behind a progress bar.

## Using the list

- **Record each pick** where the project keeps its design decisions
  (`core-design.md`, or `hedgehog decision add`), with the part of the
  game that owns it.
- **Check a pick is still current** before installing it: `npm view <name>
  version deprecated license time.modified`. This list is a snapshot; if a
  pick is deprecated or its license changed, choose another and say so.
- **Install the picks together, before the first layer that uses them.**
  Three.js add-ons pin a range of `three`, and some lag its latest
  release. On a peer conflict, move `three` to a version every pick
  accepts or drop the add-on; never force the install.
- **Check the license** before adding anything off this list. LYGIA, a
  popular shader library, is free for noncommercial use only.
- **Keep the rules apart from the drawing.** Rules and simulation never
  import a renderer or a browser-only package. `phaser`, `zzfx`,
  `nipplejs`, `@pixi/sound`, and `@dgreenheck/ez-tree` throw when imported
  without a window or audio device, which breaks headless tests.
- **Step physics at a fixed timestep and pass the seed in.** `Math.random`
  or a frame-time delta inside the rules ends determinism, and replays,
  tests, and verified scores with it.
- **On Phaser, Babylon.js, or PlayCanvas, choose who owns physics.**
  Built-in physics runs inside the engine; keep the rules testable
  without it, or use Rapier in the simulation.
- **Treat network messages as input**, so the rules never know whether a
  move was local or remote.
- **Under a Content Security Policy**, PixiJS needs `import
  "pixi.js/unsafe-eval"` before its first render unless `unsafe-eval` is
  allowed, and Rapier needs `'wasm-unsafe-eval'` in `script-src`.

Two projects are worth reading, not installing: `phoboslab/q1k3` (a
minimal first-person shooter) and `PavelDoGreat/WebGL-Fluid-Simulation`.
