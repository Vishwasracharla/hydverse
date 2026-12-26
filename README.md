# HYDverse

A browser multiplayer driving game set in Hyderabad. The current build lets you and up to seven friends drive cars and motorbikes, or walk, from the Durgam Cheruvu Cable Bridge through Madhapur and Mindspace to HITEC City and Cyber Towers, west to Gachibowli and the Financial District, and east to Jubilee Hills and Banjara Hills, compiled from OpenStreetMap. [COVERAGE.md](COVERAGE.md) lists what is built. Road layout is real. Hills follow a 30 m satellite ground model. Flyover heights, most building heights, road widths and building facades are estimates. See PLAN.md for the roadmap and STATUS.md for measured results.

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
| M | Map, and a click on a road sets your destination | Same |
| C | Change the view | Same |
| P | Photo mode: fly the camera, save a picture | Same |
| G | Hide or show the display | Same |
| H | Show all keys | Same |
| F3 | Developer panel: frame rate, frame times, memory, streaming | Same |
| V | Hold to talk, in a room | Same |
| B | Whisper, normal or shout | Same |
| N | | Horn |
| Esc | Settings, key changes and graphics | Same |

**Places** starts you at the cable bridge, Inorbit Mall, Cyber Towers, Raidurg Metro, Gachibowli, the Financial District, Jubilee Hills Road 45, Jubilee Hills Check Post or Banjara Hills.

Click the game to look around with the mouse. Without a built map the game opens a labelled synthetic test scene, also available at `/?scene=synthetic`. Add `?route=corridor` to begin at Cyber Towers on the Raidurg corridor, `?route=hitec` to begin on the HITEC City loop, `?route=financial` to begin on the Gachibowli and Financial District loop, `?start=330` to begin part-way round the loop, in metres, `?vehicle=bike` to begin on the motorbike, or `?debug` to open the developer panel. Graphics choices are remembered, unless the address names one.

## Look

The whole map has generated building fronts, footpaths, trees and street objects, which load as you drive near them. The bridge, Cyber Towers, Raidurg station and Inorbit Mall have their own models. `?inspect` colours buildings by where their height comes from. Settings has three quality levels, eight times of day, six kinds of weather, traffic and eight characters. In a room the host's time and weather apply to everyone. `?quality=low` and `?time=night` do the same from the address. [VISUAL_OVERHAUL.md](VISUAL_OVERHAUL.md) lists what is real, estimated and missing. `pnpm assets:build` rebuilds the models and textures.

## Play with friends

```sh
pnpm play:lan            # builds the game and lets devices on your Wi-Fi in
```

1. Open the printed network address yourself, such as `https://192.168.1.20:2567`. The browser warns that the address is not private, because your own computer made the certificate. Choose the option to continue. Then choose **Play with friends**, then **Create a private room**.
2. Send the invite link. Your friend must be on the same network and will see the same warning. Your firewall may need to allow port 2567 over TCP and port 2568 over UDP and TCP.
3. You arrive beside the same car. E drives, F rides as passenger.

A room holds 8 people and is not listed anywhere, so only people with the code can join. Invites work for 6 hours. If someone loses their connection, their seat is kept for 20 seconds, and reloading the page also returns them to it. An empty room closes.

`pnpm play` is the same but accepts only this computer. Neither is meant for the internet. For that see [DEPLOY.md](DEPLOY.md); nothing is online yet. `PORT`, `VOICE_PORT`, `MAX_ROOMS` and `INVITE_MINUTES` can be set as environment variables. `/health` says whether the server is up, and `/stats` reports rooms and step time.

The server decides every position, seat and recovery. Browsers send only key presses and camera direction. If the page and server were built from different code or maps, joining is refused with a message to refresh.

### Rides and host controls

The person who opened the room is the host. The host can click the map (M) to set a destination. Everyone sees a beacon and how many have arrived, and can still drive anywhere. In **Room**, the host can remove someone, which also stops new people joining until the host allows it again.

### Voice

Choose **Turn on microphone**, then hold V to talk. **Room** has an always-on mode, and mute, block and report for each person.

- Voices fade with distance and are cut at 20 m, at 3 m for a whisper and at 40 m for a shout. The server stops sending the audio, so turning up the volume does not help.
- Blocking works both ways and at once. It lasts while you are both in the room. Someone who leaves and joins again is a new person to the server.
- Nothing is recorded. Reports hold the time, room code, two names and a reason, in `apps/server/reports` on the computer running the game.
- Microphones need a secure page, so `pnpm play:lan` uses HTTPS and needs `openssl`. Without it, or without the voice program, driving still works.

## Check it

```sh
pnpm typecheck
pnpm test                # includes real-time server tests, about 15 s
pnpm map:test
pnpm test:laps           # five simulated laps in each vehicle
pnpm test:e2e            # behaviour only, not performance
pnpm test:voice          # real browsers and a test tone through the voice server, about 45 s
pnpm load:drive          # server load with 2, 5, 10 and 20 players
pnpm load:voice          # the same for voice
pnpm build
pnpm bench               # 105 s in installed Chrome, saves to artifacts/bench
```

Keep the Chrome window visible during `pnpm bench`. Change one setting at a time with `--resolution=960x540`, `--distance=300`, `--materials=flat` or `--scale=0.8`. The in-game **Run benchmark** button does the same drive in any browser and exports the result as JSON.

To test a release as it would run online, run `deploy/build.sh`, then `pnpm rehearse <release>`. Both need Docker. [PILOT.md](PILOT.md) is the test sheet for friends.

## Map

The first build downloads the pinned extract and takes 10 to 12 minutes on the owner's laptop. GitHub also builds and tests the map on every pull request.

`maps/hyd-bridge/source.json` pins the extract, boundary and checksum. `corrections.json` holds every hand-authored height, keyed by OpenStreetMap way ID. `pnpm map:build --overlay` also draws top-down pictures in artifacts/map. The build fails if a route, clearance, grade or seam check fails.

`buildings.json.gz` holds the merged building heights and the outlines that OpenStreetMap lacks. `elevation.json.gz` holds the ground heights, made by `uv run --all-groups python -m hydcity.regional.elevation` in `tools/city`. The first build after a road or elevation change solves the terrain, which takes longer, then keeps the result in `.cache`. `landmarks.json` says what each landmark model is based on. `pnpm map:edit` opens a local editor at http://localhost:5195 for correcting buildings; it saves `buildings.json`, which the next map build applies. [HYDERABAD_DATA_AUDIT.md](HYDERABAD_DATA_AUDIT.md) covers the wider area, [GEOGRAPHIC_ACCURACY.md](GEOGRAPHIC_ACCURACY.md) compares the game with its source, and [BENCHMARKS.md](BENCHMARKS.md) lists speed results.

To repeat the regional work, run these in `tools/city`, each as `uv run --all-groups python -m hydcity.regional.…`, with `C=../../maps/west-hyderabad/.cache`: `fetch $C`, `merge $C`, `audit $C`, `photos $C/photos.json`, `export $C ../../maps/hyd-bridge`, `accuracy`, `report`. The downloads are large and stay out of Git.

Map data © OpenStreetMap contributors, Overture Maps Foundation. Added buildings and heights are from Google Open Buildings and Microsoft. Ground heights are adapted from [GEDTM30](https://zenodo.org/records/25388087) (CC BY 4.0), and lake levels from Copernicus DEM GLO-30. The merged data is available under the [Open Database License](https://www.openstreetmap.org/copyright). Review its share-alike terms before publishing the compiled map.

## First prompt

Read CLAUDE.md, PLAN.md and STATUS.md. Build HYDverse directly in this folder. Start coding M0 immediately, run the browser benchmark, then implement M1 and M2 so I can drive across the Durgam Cheruvu Cable Bridge on real mapped roads. Continue through multiplayer and proximity voice in order as local tests permit. Keep synthetic test scenes clearly labeled. Record measured results, gaps and exact launch commands in STATUS.md. Leave paid hosting and public deployment for my approval. Give me a runnable demo at each milestone.

## Resume prompt

Read the three project files again, inspect the working tree and resume the first unfinished testable task in STATUS.md. Preserve working features. Run tests and update the build record before finishing.
