# HYDverse build record

M0 is built and measured on the owner's laptop. Its scene is synthetic. No Hyderabad geography, multiplayer or voice exists yet.

| Milestone | Status | Evidence needed |
|---|---|---|
| M0 Laptop | Target met on 2026-12-26 (synthetic scene) | Session 1 below. Repeat on the real scene in M2 |
| M1 Geography | Pending | Manifest, five checks, route and screenshots |
| M2 Driving | Pending | Car and bike replays, FPS |
| M3 Multiplayer | Pending | Two devices, seat races and isolation |
| M4 Voice | Pending | Three clients, blocked listener and revocation timing |
| M5 Pilot | Pending | Private tests, deployment and measured capacity |
| M6 City | Pending | District coverage and regression evidence |

## Next action

M1 step 1: locate the Durgam Cheruvu Cable Bridge and both approach junctions in OpenStreetMap, then store a reviewed bounding box, origin, timestamp, source URL, license, checksum and known gaps in maps/hyd-bridge.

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
