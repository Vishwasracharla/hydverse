# HYDverse

A browser multiplayer driving game set in Hyderabad. The current build lets you and up to seven friends drive cars and motorbikes, or walk, around the Durgam Cheruvu Cable Bridge corridor, compiled from OpenStreetMap. Road layout is real. Heights, road widths and building facades are estimates. See PLAN.md for the roadmap and STATUS.md for measured results.

## Run it

Needs Node 22.12 or newer and [uv](https://docs.astral.sh/uv/) for the map compiler.

```sh
corepack enable pnpm     # once, makes pnpm available
pnpm setup:local         # once, installs packages and the test browser
pnpm map:build           # once, downloads the pinned map extract and compiles it
pnpm dev                 # open http://localhost:5173, for one player or several windows here
```

| Key | On foot | In a vehicle |
|---|---|---|
| W A S D or arrows | Walk | Drive and steer |
| Space | Jump | Handbrake |
| Left Shift | Sprint | |
| E | Drive the nearest vehicle | Get out when stopped |
| F | Ride as passenger | |
| R | Return to safe ground | Return to the last road position |
| M | Map | Map |
| Esc | Settings, key changes and graphics | Same |

Click the game to look around with the mouse. Without a built map the game opens a labelled synthetic test scene, also available at `/?scene=synthetic`. Add `?start=330` to begin part-way round the loop, in metres, or `?vehicle=bike` to begin on the motorbike.

## Play with friends

```sh
pnpm play:lan            # builds the game and lets devices on your Wi-Fi in
```

1. Open the printed network address yourself, such as `http://192.168.1.20:2567`, and choose **Play with friends**, then **Create a private room**.
2. Send the invite link. Your friend must be on the same network. Your firewall may ask to allow port 2567.
3. You arrive beside the same car. E drives, F rides as passenger.

A room holds 8 people and is not listed anywhere, so only people with the code can join. Invites work for 6 hours. If someone loses their connection, their seat is kept for 20 seconds, and reloading the page also returns them to it. An empty room closes.

`pnpm play` is the same but accepts only this computer. Neither is meant for the internet: there is no encryption or hosting yet. `PORT`, `MAX_ROOMS` and `INVITE_MINUTES` can be set as environment variables. `/health` reports open rooms and server step time.

The server decides every position, seat and recovery. Browsers send only key presses and camera direction. If the page and server were built from different code or maps, joining is refused with a message to refresh.

## Check it

```sh
pnpm typecheck
pnpm test                # includes real-time server tests, about 15 s
pnpm map:test
pnpm test:laps           # five simulated laps in each vehicle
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
