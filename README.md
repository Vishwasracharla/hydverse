# HYDverse

A browser multiplayer driving game set in Hyderabad. The current build lets you drive the Durgam Cheruvu Cable Bridge corridor, compiled from OpenStreetMap. Road layout is real. Heights, road widths and building facades are estimates. See PLAN.md for the roadmap and STATUS.md for measured results.

## Run it

Needs Node 22.12 or newer and [uv](https://docs.astral.sh/uv/) for the map compiler.

```sh
corepack enable pnpm     # once, makes pnpm available
pnpm setup:local         # once, installs packages and the test browser
pnpm map:build           # once, downloads the pinned map extract and compiles it
pnpm dev                 # open the printed address
```

W/S drive and brake, A/D steer, Space handbrake, R reset. Arrow keys also work. Without a built map the game opens a labelled synthetic test scene, also available at `/?scene=synthetic`. Add `?start=330` to begin part-way round the loop, in metres.

## Check it

```sh
pnpm typecheck
pnpm test
pnpm map:test
pnpm test:e2e            # behaviour only, not performance
pnpm build
pnpm bench               # 105 s in installed Chrome, saves to artifacts/bench
```

Keep the Chrome window visible during `pnpm bench`. Change one setting at a time with `--resolution=960x540`, `--distance=300`, `--materials=flat` or `--scale=0.8`. The in-game **Run benchmark** button does the same drive in any browser and exports the result as JSON.

## Map

`maps/hyd-bridge/source.json` pins the extract, boundary and checksum. `corrections.json` holds every hand-authored height, keyed by OpenStreetMap way ID. `pnpm map:build --overlay` also draws top-down pictures in artifacts/map. The build fails if a route, clearance, grade or seam check fails.

Map data © OpenStreetMap contributors, available under the [Open Database License](https://www.openstreetmap.org/copyright). Review its share-alike terms before publishing the compiled map.

## First prompt

Read CLAUDE.md, PLAN.md and STATUS.md. Build HYDverse directly in this folder. Start coding M0 immediately, run the browser benchmark, then implement M1 and M2 so I can drive across the Durgam Cheruvu Cable Bridge on real mapped roads. Continue through multiplayer and proximity voice in order as local tests permit. Keep synthetic test scenes clearly labeled. Record measured results, gaps and exact launch commands in STATUS.md. Leave paid hosting and public deployment for my approval. Give me a runnable demo at each milestone.

## Resume prompt

Read the three project files again, inspect the working tree and resume the first unfinished testable task in STATUS.md. Preserve working features. Run tests and update the build record before finishing.
