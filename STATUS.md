# HYDverse build record

M0 to M3 are built and measured on the owner's laptop. You can drive a car or motorbike and walk in the real Durgam Cheruvu bridge corridor, alone or with friends in a private room. Voice does not exist yet.

| Milestone | Status | Evidence needed |
|---|---|---|
| M0 Laptop | Target met on 2026-12-26 (synthetic scene) | Session 1 below. Repeat on the real scene in M2 |
| M1 Geography | Automated checks pass on 2026-12-26. Human recognition test pending | Session 2 below |
| M2 Driving | Simulated laps, browser tests and FPS pass on 2026-12-26. Human playtest pending | Session 3 below |
| M3 Multiplayer | Automated checks pass on 2026-12-26 with separate browsers on one laptop. Two-device test pending | Session 4 below |
| M4 Voice | Pending | Three clients, blocked listener and revocation timing |
| M5 Pilot | Pending | Private tests, deployment and measured capacity |
| M6 City | Pending | District coverage and regression evidence |

## Next action

1. Owner: run `pnpm play:lan` and join from a second device. Drive together, then swap seats (M3 gate).
2. Owner: comment on the handling and confirm the place is recognizable (M1 and M2 gates).
3. M4: proximity voice.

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

## Session 3: 2026-12-26, M2

**Changed:** packages/sim (Rapier world, car, motorbike, walker, seats, recovery, collision tiles), apps/web (tile streaming and eviction, follow camera, models, key remapping, minimap, district map, settings), tools/city (lake outlines for the map). The M0 test scene now runs on the same physics.

**Commands and results**

| Command | Result |
|---|---|
| pnpm typecheck | Pass |
| pnpm test | 50 passed, including one lap in each vehicle |
| pnpm test:laps | Pass, five laps in each vehicle |
| pnpm map:build, pnpm map:test | Pass, hash 1ab356082572, 11 passed |
| pnpm test:e2e | 12 passed, headless, behaviour only |
| pnpm bench | Pass on the real map with physics |

**Five-lap gate, simulated without a browser:** 8.6 km loop, both vehicles. Each lap ended with parking, getting out, walking, getting back in and recovering.

| | Car | Motorbike |
|---|---|---|
| Lap time | 534 s | 528 s |
| Largest distance from the route line | 1.5 m | 0.5 m |
| Time airborne or off the road | None | None |
| Collision tiles held at once | At most 12 | At most 12 |

Replays: artifacts/replay (local, ignored by git).

**Memory in the browser:** five stops around the loop, visited twice at 300 m draw distance. Tiles, meshes and colliders did not build up on the second pass.

**Benchmark:** same machine, window and preset as session 1. Build 8225f09, car.

| Measure | Result | Target |
|---|---|---|
| Median FPS | 59.9 | At least 30 |
| p95 frame time | 16.8 ms | At most 50 ms |
| Slowest frame | 19.2 ms | |
| Hitches over 100 ms | 0 | |
| Main-thread time, p95 | 1.0 ms | |
| Peak draw calls / triangles / active chunks | 97 / 36,807 / 32 | |

**Limitations and unresolved tests**

- No person has judged the handling, and no friend has tried the game.
- The five laps ran in simulation. The browser drive covered one benchmark run and separate stops around the loop.
- The motorbike rests on four close support points, so it cannot fall over sideways. Its lean is visual.
- Mouse look needs a person to test it. Headless tests cannot lock the pointer.
- The V key for talking arrives with voice in M4.
- Distant tiles use plain walls and no road paint. There are no separate low-detail meshes.
- No sound, traffic or pedestrians.

## Session 4: 2026-12-26, M3

**Changed:** apps/server (Colyseus room, web files and health page on one port), packages/protocol (messages, input queue, prediction), packages/sim (client steps, world start-up fix), apps/web (rooms, invite panel, friends' avatars, name tags, map pins), tools/build-info.mjs.

**Commands and results**

| Command | Result |
|---|---|
| pnpm typecheck | Pass |
| pnpm test | 84 passed, 15 of them against a running server |
| pnpm test:laps | Pass |
| pnpm map:test | 11 passed |
| pnpm test:e2e | 15 passed, headless, behaviour only |
| pnpm bench | Pass, single player |

**Gate evidence, one laptop:** two separate browser contexts joined by link, saw each other, and rode in one car as driver and passenger. A third in another room saw neither. Two physical devices have not been tried.

**Also tested:** two players pressing for the same seat, dropping out while driving, returning within the grace period, losing the seat after it, reloading the page, expired invites, wrong codes, version and map mismatches, stale and repeated input, forged positions and seats, floods, and a server that is not running.

**With a simulated 100 ms round trip:** the car responded in 40 to 51 ms over three runs. The driver's view never jumped by more than 3 cm, and driver, passenger and server agreed to within 10 cm after stopping. Each key press reached the server and came back in about 136 to 143 ms, including queueing.

**Server load:** room steps took 0.8 ms at p95 with 2 and with 8 players, against 16.7 ms available. Snapshots run at 20 a second, about 5 KB/s per player with 2 players and 11 KB/s with 8, measured as JSON.

**Benchmark:** same machine, window and preset as session 1. Build 6eaf16c, car, single player: median 59.9 FPS, p95 16.7 ms, slowest 16.8 ms, no hitches over 100 ms.

**In a room:** 15 s in installed Chrome on the same laptop, one player and the server together: median 16.7 ms a frame, p95 16.8 ms, slowest 22.9 ms. A short check, not the full benchmark. No friends were on screen.

**Fixed on the way**

- Two rooms opened at the same moment shared physics memory. Players in one could move players in the other, and closing either crashed the server. A test now covers it.
- Driving keys did nothing after closing a panel with its button.

**Limitations and unresolved tests**

- `pnpm play:lan` has not been tried from a second device, and the firewall may need port 2567 opened.
- Real networks with packet loss are untested. The 100 ms test had steady delay.
- An unexpected server error would close every room, because rooms share one process. Rooms do not survive a restart.
- Players do not collide with each other or get hit by vehicles.
- No encryption or public hosting. That needs the owner's approval.
