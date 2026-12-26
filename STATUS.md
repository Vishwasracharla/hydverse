# HYDverse build record

M0 and M1 are built and measured on the owner's laptop. The game now opens on the real Durgam Cheruvu bridge corridor. Collision, multiplayer and voice do not exist yet.

| Milestone | Status | Evidence needed |
|---|---|---|
| M0 Laptop | Target met on 2026-12-26 (synthetic scene) | Session 1 below. Repeat on the real scene in M2 |
| M1 Geography | Automated checks pass on 2026-12-26. Human recognition test pending | Session 2 below |
| M2 Driving | Pending | Car and bike replays, FPS |
| M3 Multiplayer | Pending | Two devices, seat races and isolation |
| M4 Voice | Pending | Three clients, blocked listener and revocation timing |
| M5 Pilot | Pending | Private tests, deployment and measured capacity |
| M6 City | Pending | District coverage and regression evidence |

## Next action

1. Owner: drive the bridge both ways and say whether it is recognizable and the turns are right. This closes the M1 gate.
2. M2: add Rapier with the compiled deck, barrier, pier and building meshes as colliders, then the capsule walker.

## Session entry template

- Date, milestone and changed files
- Commands and results
- Machine, browser and graphics preset
- Measurements and evidence paths
- Limitations and unresolved tests
- Exact next action

## Session 1: 2026-12-26, M0

**Changed:** pnpm workspace, packages/sim (fixed step, placeholder car, synthetic loop, autopilot), apps/web (renderer, HUD, graphics options, benchmark and JSON export).

**Commands and results**

| Command | Result |
|---|---|
| pnpm typecheck | Pass |
| pnpm test | 20 passed |
| pnpm test:e2e | 4 passed, headless with software rendering, behaviour only |
| pnpm bench | Pass |

**Machine:** Intel i5-1135G7, Iris Xe graphics, 32 GB RAM, Linux 6.8, Chrome 154, mains power. Window 1366×612, drawn at 1280×573. Low preset, 600 m draw distance, lit materials. Build 1c9bf21.

**Measured:** 15 s warm-up, then a 90 s autopilot drive

| Measure | Result | Target |
|---|---|---|
| Median FPS | 59.9 | At least 30 |
| p95 frame time | 16.7 ms | At most 50 ms |
| Slowest frame | 16.8 ms | |
| Hitches over 100 ms | 0 | |
| Main-thread time, p95 | 0.4 ms | |
| Peak draw calls / triangles / active chunks | 56 / 13,938 / 16 | |

Evidence, kept locally and ignored by git: artifacts/bench/2026-12-26T06-53-08-201Z.json and .png.

**Limitations and unresolved tests**

- The scene is light and has no real map data, so this does not predict the frame rate of the real corridor.
- The display limits results to 60 FPS, so spare GPU capacity is unknown.
- Not measured: battery power, Firefox, a full 1280×720 buffer, a long thermal soak. The 960×540, 300 m and flat-material options work but were not benchmarked because the target was met.
- The car has no collision and drives through buildings. Rapier arrives in M2.

## Session 2: 2026-12-26, M1

**Changed:** tools/city (map compiler and tests), maps/hyd-bridge (source manifest and hand-authored corrections), packages/sim (map format, surface heights, road lookup, route driver), apps/web (bridge scene, road names, attribution, map loading).

**Commands and results**

| Command | Result |
|---|---|
| pnpm map:build | Pass, all build checks. A second build from a fresh download gave the same hash, fac43460ef6d |
| pnpm map:test | 11 passed, invented network |
| pnpm typecheck | Pass |
| pnpm test | 27 passed, including drives of the compiled map |
| pnpm test:e2e | 7 passed, headless, behaviour only |
| pnpm bench | Pass on the real map |

**Map:** OpenStreetMap snapshot 2026-12-26, 3.3 × 1.8 km, 91 tiles, 5.4 MB, 120,361 triangles, 1,440 road edges, 2,046 buildings.

**Checked against the source**

- Deck centrelines match source nodes. Both approaches, the bridge and both slip ramps connect legally.
- A simulated car drove the full 8.6 km loop, which crosses the bridge both ways, and both slip ramps. No falls, no step over 6 cm, never off the road.
- At least 4.8 m of clearance wherever a deck passes over a road. Steepest grade 7.7%.
- Top-down overlays and street pictures: artifacts/map (local, ignored by git).

**Benchmark:** same machine, window and preset as session 1. Build ec8fa85. The drive starts on the Madhapur approach and crosses the bridge.

| Measure | Result | Target |
|---|---|---|
| Median FPS | 59.9 | At least 30 |
| p95 frame time | 16.7 ms | At most 50 ms |
| Slowest frame | 18.8 ms | |
| Hitches over 100 ms | 0 | |
| Peak draw calls / triangles / active chunks | 97 / 34,438 / 32 | |

**Estimated, not measured**

- All deck, ramp and lake heights. The ground is flat because the source has no elevation. Real Jubilee Hills is hilly.
- Heights of 2,024 of 2,046 buildings, and every facade.
- All road widths, from lane counts or road class.
- Pylon shape, height and position, and the cable count and layout. The 233.85 m main span is from published reports.

**Limitations**

- 176 building footprints were trimmed and 6 dropped where they overlapped estimated road widths.
- Five ground roads beside ramp ends lose up to 3 m of width. The manifest lists them.
- No collision with buildings, piers or barriers. Water, deck edges and the map boundary stop the car.
- No metro viaduct, footpaths, trees, signals or signs. No terrain.
