# HYDverse | From one street to a city

## Product decision

Build for desktop browsers first, with a low graphics preset for a 32 GB laptop with unknown integrated graphics. Target a believable, navigable Hyderabad at real scale. Prioritize correct turns, road levels and landmarks ahead of photorealistic surfaces. First area is the Durgam Cheruvu Cable Bridge corridor between the Madhapur and Jubilee Hills sides. Include a safe meeting area, the bridge and a turning route on each approach. Start with roughly 1–2 km of connected roadway, expanding the boundary to reach usable junctions. Confirm actual geography from the source before setting the boundary.

The first demo takes about three minutes. A host creates a private room. A friend joins by link and finds the host by the lakeside. They speak, take separate vehicles, cross the bridge and lose voice contact. They meet at a marked point and hear each other again. A second run lets them ride together. Test whether they choose to keep exploring after the scripted run.

## Technology choices

| Layer | Default | Responsibility |
|---|---|---|
| Workspace | pnpm workspaces, supported Node LTS, TypeScript strict | One lockfile, shared types |
| Client | Vite, Three.js WebGL2, React DOM | Three.js owns the animation loop. React handles menus, HUD and accessibility |
| Physics | Rapier 3D WASM | Static collision, character controller, arcade vehicles and ray queries |
| City compiler | Python, pyproj, Shapely, pyosmium for PBF | Offline conversion of licensed geographic features to compact tiles |
| Art | Blender, GLB, instancing, texture atlases | Original landmarks and reusable local architecture |
| Multiplayer | Colyseus on Node, shared simulation code | Private authoritative sessions, movement, seats and reconnect |
| Voice | mediasoup SFU on Linux, mediasoup-client, Web Audio | Server controls delivery per listener. Client adds spatial sound |
| Tests | Vitest, pytest, Playwright, scripted clients | Logic, geography, browser and room tests |
| Persistence | In-memory private rooms first | Add PostgreSQL only for accounts, saved vehicles or durable reports |

Use WSL2 or a Linux host for native media dependencies when needed. Keep voice separate so native build issues never block driving. No AI inference, cloud graphics, paid APIs or permanent database required for the first drive.

## Repository layout to create

- apps/web/src/game — renderer, fixed-step loop, camera, controls, streaming and audio
- apps/web/src/ui — launcher, settings, HUD, minimap and voice controls
- apps/server — Colyseus rooms, session identity, authoritative simulation and voice policy
- apps/voice — authenticated media signaling and server-managed consumers
- packages/sim — shared movement, vehicles, collision loading and constants
- packages/protocol — versioned message schemas and validation
- tools/city — source fetch, clipping, geometry, tile export and checks
- maps/hyd-bridge — source manifest, bounds, hand-authored corrections and control points
- assets — licensed models, textures, audio and attribution ledger
- tests — tiny fixtures, replay routes, browser and load tests
- artifacts — ignored local captures, profiles and test reports

Create scripts as their dependencies land. Document pnpm setup:local, pnpm map:build, pnpm dev, pnpm test, pnpm typecheck, pnpm build, pnpm test:e2e and pnpm bench. Supply .env.example with placeholders and ignore credentials, raw extracts, generated caches and recordings. A fresh checkout should run a tiny offline fixture without credentials.

## M0 • Prove the laptop can render the game

- Detect WebGL2, log renderer when exposed, viewport, pixel ratio and browser. Explain unsupported hardware or software rendering. Provide a low preset, adjustable render scale and a visible benchmark button.
- Create a small explicitly synthetic road, simple buildings, car, chase camera and FPS display. Use a fixed simulation timestep, clamp catch-up after a background tab and interpolate render transforms. Keep per-frame state outside React.
- Low preset starts at 1280×720 internal resolution maximum, pixel ratio capped at 1, no real-time shadows or postprocessing. Use simple materials, fog and instanced props. Expose draw calls, triangles, active chunks and frame-time percentiles.
- Replay the same 90-second drive after 15 seconds of warm-up. Initial target on the user's actual machine is median at least 30 FPS and p95 frame time at most 50 ms. Record hitches over 100 ms. These are acceptance targets. If slow, test 960×540, fewer visible tiles and fewer materials independently. Save before/after numbers. Keep building map logic if physical device tests are pending.

## M1 • Compile the real bridge corridor

1. Locate the bridge and approach roads in OpenStreetMap. Verify the water crossing and both junctions visually. Store a reviewed bounding box, origin, timestamp, source URL, license, checksum and known gaps in a manifest. Use a small permitted OSM export for iteration or clip a regional Geofabrik PBF offline. Cache input locally. No live map requests during driving.
2. Keep source IDs. Read roads, access, direction, lanes, widths, bridges, layers, tunnels, building polygons, heights, water and land use, including multipolygons. Keep service roads separate from major carriageways. Exclude pedestrian-only links from car routing. Preserve left-hand traffic. Report missing tags and invalid geometry.
3. Convert WGS84 longitude/latitude with pyproj always_xy to UTM 44N, EPSG:32644 for this corridor. Subtract one fixed local origin. Use metres with X east, Y up and Z south. Test inverse projection and scale. All clients, server collisions and minimap use that same transform.
4. Construct the graph before splitting into tiles. Connect roads at genuine shared junctions. Keep stacked crossings disconnected. Build surface strips with joins and intersection fills. Use width tags first, lane estimates second, configurable class defaults last. Treat layer as relative order, never as surveyed elevation. Hand-author a smooth bridge and ramp profile if elevation is absent. Record estimates. Check that lake water is below the deck.
5. Extrude building footprints with holes. Prefer recorded height, then floor count, then seeded district templates. Tag estimated values. Render a distinct original bridge silhouette, barriers, supporting pylons and cable geometry. Use authorized references. Generated facades are approximations.
6. Begin with 256 m tiles. Export a versioned manifest, tile-local geometry, lightweight collision meshes, road graph, spawn points, attribution and provenance. Keep a shared coordinate grid and matched boundary vertices. Assign one owner per collider. Bake identical map hashes for server and client.
7. Validate one control point at each approach, a bridge midpoint and two connecting turns against the source. Check junction connectivity, one-way restrictions, both legal driving directions, tile seams and collision clearance. Record a top-down overlay and a street-level screenshot. Manual corrections belong in a reproducible patch file keyed by source ID.

Gate — a person can recognize the bridge, follow correct turns from both sides and cross without falling, jumping a seam or taking a false turn onto a different level. If data is missing, list the affected segments explicitly.

## M2 • Make driving enjoyable

- Controls — WASD move or drive, mouse look, Shift sprint, Space jump or handbrake, E enter or exit, R recover, M map, V hold to talk, Escape release pointer and open settings. Support remapping. Clear held keys and microphone transmission on blur.
- Use a capsule controller and camera collision. Start with one original compact car, speed-dependent steering, braking, reverse, grip, suspension queries and a spring chase camera. Implement a simplified stable motorbike next with visual leaning. Give both a driver and passenger seat.
- Exit only onto safe ground. Recover at the last valid road checkpoint. Add a north-up minimap from the same road data, speedometer, meeting marker and reset. Let players explore freely inside the loaded district. Mark incomplete roads clearly.
- Stream a near ring of collision and visuals plus lower-detail distant scenery. Prefetch along velocity. Keep current ground loaded until replacements are ready. Stop safely at unloaded terrain. Dispose GPU resources on eviction.

Gate — drive the route five times in both vehicles, park, exit, walk, re-enter and recover. Check for accumulating meshes and repeat the M0 benchmark on the real scene. Save a replay and screenshot. Allow a friend to test without reading the developer console.

## M3 • Two friends in one world

- Start with a private invite code, guest nickname, random session identity and expiring reconnect token. Display the build and map revision. Reject mismatches with instructions to refresh. Bind player identity to the server session.
- Run fixed server physics steps, initially 60 Hz, and replicate changes around 15–20 Hz. Measure CPU before scaling. Send sequenced input, steering, buttons and requested actions. Never accept arbitrary position, seat ownership or voice distance from the browser.
- Validate rates and ranges. Server resolves movement, collisions, vehicle seat races and recovery. Predict local movement, reconcile with acknowledged inputs and interpolate remote snapshots. Include remote driver and passenger transforms. Release orphaned seats after a short, tested reconnect grace period.
- Test two browser contexts, simultaneous seat entry, disconnect while driving, expired invite, stale input, room separation and a simulated 100 ms round trip. Ensure players cannot occupy one seat twice or teleport through a forged input.

Gate — two distinct devices join the same room, see each other move and can travel together in the same vehicle. A third client in a separate room sees no cross-room state.

## M4 • Nearby speech only

Use an SFU, a server that forwards each speaker's audio only to authorized listeners. mediasoup is the default because the game server needs explicit control over each audio path. If replacing it with a managed provider, demonstrate equivalent server-enforced restrictions before switching. Client-side volume or unsubscribe controls alone cannot enforce privacy.

- Request microphone access only after an explicit action. Default to push-to-talk. Provide a microphone indicator, mute self, mute player, block, report and leave. Keep gameplay usable after permission denial. No recording by default.
- Authenticate media connections with a short-lived credential bound to the game session and room. Server maps authorized microphone producers to avatars. Create initially paused consumers only for eligible listeners. Resume after setup and a fresh policy check. Ignore client requests for arbitrary speakers.
- Use authoritative 3D avatar distance. Voices fade smoothly to zero at the speaker's range: 3 m for a whisper, 20 m normally, 40 m for a shout. Enter the audible set at 92% of the range, revoke at the range. Check at least 10 times per second and immediately on teleports, blocks, room changes and disconnects. Fail closed on stale position data or lost control connection. Bound and measure revocation delay.
- Apply Web Audio directional panning and gain locally with camera orientation. Prevent duplicate playback. Use the same distance rule for passengers. Add room acoustics later.
- Test with three separate clients and a generated test tone. A speaks, B at 5 m receives audio, C at 40 m receives no forwarded audio. Move B beyond 20 m and inspect the SFU's consumer state and media byte counters after in-flight packets drain. Verify blocking, re-entry, forged requests, tab blur, reconnect while far away and a different room at identical coordinates. Log timing and packet counts without storing speech.
- Run a headphone test with real friends on different networks. Check HTTPS, browser permissions, firewall rules, reachable media addresses and TURN fallback for restrictive networks.

Gate — both friends can talk naturally at the meeting point. A distant or blocked listener receives no new speech after revocation, even with local gain turned up. Publish the measured delay and any limitations in test notes.

## M5 • Private pilot and deployment

1. Build immutable web assets and map chunks with content hashes. Run a single game server and media worker near the testers. Serve web via HTTPS, signaling via WSS, configure UDP and relay connectivity. Keep signing secrets server-side. Provide a local-only mode and an explicit development versus staging configuration.
2. Add health checks, graceful shutdown, room capacity, rate limits, invite expiry, host kick, moderation flow, error reporting and a rollback to a matching client/server/map release. Keep sensitive tokens, audio and precise location histories out of logs. Provide a privacy notice and test block enforcement before inviting strangers.
3. Run local scripted load at 2, 5, 10 and 20 clients. Include separate media tests with realistic active speakers. Record server tick p95, memory, egress per listener, disconnects and audio dropouts. Estimate cost using measured usage and current provider pricing. Set the cap at the highest stable tested level. Use an invite-only pilot first.
4. Give five pairs a link. Ask them to meet at the bridge, ride apart, regroup and swap drivers without coaching. Record join friction, time to first conversation, wrong turns, recognition of the location, device performance and whether they choose a second ride. Fix repeated failures before adding area.
5. For the first repeatable activity, let a host place a group ride destination and regroup riders at checkpoints. Keep free exploration available. Only add persistent profiles if testers ask to return.

## M6 • Citywide expansion

- Extend the road graph toward HITEC City and Cyber Towers, then Gachibowli and the Financial District. Add a second distinct destination such as Tank Bund after validating long uninterrupted drives. Later cover Old City, Secunderabad, remaining neighborhoods and the ORR. Track uncovered areas openly.
- Maintain one Hyderabad origin, deterministic tile builds, district manifests, route regression tests, spawn validation, missing-data reports and landmark review. Add tile generation to CI. Benchmark long rides and low-end clients before enlarging the draw radius.
- Measure accuracy separately for road connectivity, bridge levels, footprints, heights and recognizable facades. Report measured versus estimated geometry separately. No claim of exact citywide reproduction. Use licensed surveys, owned footage and custom models for important facades. Interior spaces are separate authored scenes.
- Scale by adding private rooms first. For larger shared sessions use spatial interest filtering, then evaluate regional server handoffs with uninterrupted voice and vehicle ownership. Keep friends in a common session until that is proven.
- Defer dense traffic, real-time weather, cosmetic sales, property, open public chat and AI shopkeepers. Each requires its own performance, safety or business case.

## Data and asset checklist

Use © OpenStreetMap contributors with a visible link to https://www.openstreetmap.org/copyright in the map UI and credits. Review ODbL obligations for distributed source, modified databases and produced works, and provide required notices and data access before public distribution. Record asset author, URL, license, modifications and redistribution rights. Use owned or properly licensed references. Do not extract map meshes or imagery from proprietary map services. Use original signage and vehicle designs.

## Implementation references

- OSM extracts — https://download.geofabrik.de/asia/india/southern-zone/
- Attribution — https://osmfoundation.org/wiki/Licence/Attribution_Guidelines
- Three.js — https://threejs.org/docs/pages/WebGLRenderer.html
- Rapier — https://rapier.rs/docs/user_guides/javascript/getting_started_js/
- Colyseus — https://docs.colyseus.io/
- mediasoup — https://mediasoup.org/documentation/v3/mediasoup/api/
- Web Audio — https://developer.mozilla.org/en-US/docs/Web/API/PannerNode
- Browser tests — https://playwright.dev/
