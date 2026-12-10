# Brickleton

A town builder in the browser where every building, vehicle and tree is made of real brick parts. Lay out a city, drop in builds, then take a car, boat or plane for a spin.

It ships with **Brickleton Island**: a seaside town of original builds (Art Deco hotels, a lighthouse, a marina club, a mansion) with palm-lined streets, beaches and causeways. It comes with ten vehicles you can drive, fly or sail, such as the Brickleton police cruiser, a cab, a fire engine, a seaplane and a speedboat.

Everything is rendered with three.js from the open [LDraw](https://www.ldraw.org/) parts library. It runs locally in Chrome, with no server, no account and no tracking.

## Quick start

You need [Node 24](https://nodejs.org/) (see `.nvmrc`), pnpm (via corepack) and Chrome.

```sh
git clone https://github.com/risingpower/brickleton.git
cd brickleton
nvm use
corepack enable
pnpm install
```

### 1. Get the parts libraries (one-off, about 140 MB)

Brickleton doesn't ship brick geometry. It builds it on your machine from two free libraries, which go in the git-ignored `data/` folder:

```sh
mkdir -p data/ldraw
curl -L -o data/ldraw/complete.zip https://library.ldraw.org/library/updates/complete.zip
git clone --depth 1 https://github.com/RolandMelkert/LDCadShadowLibrary data/shadow
```

The LDraw zip is unpacked automatically the first time it's needed.

### 2. Build the island

```sh
pnpm brickleton-builds    # the 7 landmark buildings
pnpm brickleton-vehicles  # the 10 vehicles
pnpm scenery              # trees, palms, flowers, lamps, beach umbrellas
```

These convert the parts they need, then bake each build into game meshes under `data/bake/`. Allow a couple of minutes the first time.

### 3. Play

```sh
pnpm dev
```

Open the address Vite prints and add `?preset=brickleton-island`, for example `http://localhost:5173/?preset=brickleton-island`. Without it you get an empty town to build from scratch. The two keep separate saves in your browser's storage.

## Playing

- **Select** a build or vehicle by clicking it. **R** turns it, **Enter** places it, and **Delete** puts it back in storage.
- **Drive, fly or sail** a selected vehicle with **W A S D** or the arrow keys. **Esc** sends it back to its spot. Drive into things and they get knocked over (nobody gets hurt).
- **Sunset** switches to evening, with lit windows and street lamps. **Ground** paints grass, water, sand and paving, and draws roads.
- **Build** opens the brick-by-brick builder: pick parts, snap them together and bring the result to town. **Ctrl/Cmd+Z** undoes.

## Make it yours

- **Buildings** are plain TypeScript in `tools/brickleton-builds/src/landmarks.ts`, made with a small `BrickBuilder` (plates, walls, windows, tiles). Copy a hotel, change it, and run `pnpm brickleton-builds`.
- **Vehicles** are ordinary LDraw files in `tools/brickleton-vehicles/blueprints/`, listed in `tools/brickleton-vehicles/src/roster.ts`. Make one in any LDraw editor (LDCad, LeoCAD, or an export from Studio), add it to the roster, and run `pnpm brickleton-vehicles`.
- **Your own models**: `pnpm import-ldraw <file.ldr|file.mpd> --id <id> --name <name> --tag <building|vehicle|boat|aircraft>` brings any LDraw model into the game.
- **The island layout** (roads, lots, beaches, where people walk) is in `packages/core/src/town/brickleton-island.ts`.
- **Scenery** (trees, palms, lamps) is in `tools/scenery/src/catalog.ts`.

## How it's built

```
packages/core      the game's facts: builds, town, events, the seeded play sim (plain TypeScript, no DOM)
packages/parts     LDraw parts → a compact mesh cache, with versions for each viewing distance
packages/bake      a whole build → one optimised game mesh
packages/render    three.js: viewport, town, people and vehicles, ocean, builder view
packages/adapters  optional services (BrickEconomy, Rebrickable)
apps/web           the game (Vite)
tools/*            command-line tools: generators, importers, the screenshot harness
```

A few rules hold it together:

1. **Bricks are the save format.** A build is a list of real parts (LDraw ID, colour, position) plus how they connect. Meshes are derived from it and never saved.
2. **The game draws baked meshes.** Each build is baked into one light mesh, so a town of hundreds of builds stays fast. Every triangle remembers which part it came from.
3. **Core owns the facts.** `packages/core` imports nothing from three.js, the DOM or Node. The renderer only reads it and proposes changes. The sim is fixed-tick and seeded, so the same input always gives the same result.
4. **Every change is an event.** Saves are an event log plus snapshots.

`biome.json` enforces the import boundaries, and `tests/boundaries/` proves them.

## Development

| Command                     | What it does                                                                 |
| --------------------------- | ---------------------------------------------------------------------------- |
| `pnpm dev`                  | Run the game                                                                 |
| `pnpm typecheck`            | TypeScript across the workspace                                              |
| `pnpm lint` / `pnpm format` | Biome lint and format                                                        |
| `pnpm test`                 | Unit, property and boundary tests (a few seconds)                            |
| `pnpm test:contract`        | Save-format tests on `tests/fixtures/assemblies/`                            |
| `pnpm look <scene>`         | Screenshots and frame metrics on your real GPU, written to `artifacts/look/` |
| `pnpm perf`                 | Compares the look metrics with `perf-budget.json`                            |

Tests that need the parts libraries skip themselves, with a message, while `data/` is empty. `perf-budget.json` was measured on an Apple M4 Max, so set your own baseline before relying on `pnpm perf`.

### Optional extras

- **Your own sets:** `pnpm catalogue`, `pnpm standin <set>` and `pnpm people <set>` use [Rebrickable](https://rebrickable.com/downloads/)'s CSV downloads to make rough stand-ins and minifigures for sets you own.
- **Set values:** copy `.env.example` to `.env` and add a BrickEconomy API key.
- **Booklet import** (`tools/import-reader`) reads output from a separate tool that isn't public. You can ignore it.

## Licence

The code is under the [MIT licence](LICENSE). Brick geometry and connection data come from third-party libraries under their own licences; see [NOTICES.md](NOTICES.md).

Brickleton is an independent fan project. LEGO® is a trademark of the LEGO Group, which does not sponsor, authorise or endorse this project. The repo contains nothing from LEGO: no instructions, set images or models of official sets.
