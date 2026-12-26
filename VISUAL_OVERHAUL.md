# Visual overhaul

A prototype of the realistic look, built first around the Durgam Cheruvu bridge. The finished area is about 1 km by 1 km. Roads, physics, rooms and voice are unchanged, and the map hash is still `66cd05a11a86`. The map is not extended until the owner has reviewed this area.

## Audit: what was wrong

| Part | Before |
|---|---|
| Renderer | Three.js WebGL, no tone mapping, no antialiasing |
| Materials | One flat colour per layer, no normal or roughness maps |
| Light | One sun and one sky light, no shadows, no reflections |
| Ground | One colour, no plants |
| Buildings | Extruded footprints with one repeated window |
| Vehicles and people | Boxes and cylinders |
| Bridge | Two leaning blades. Photos show one upright shaft per tower |
| Camera | Fixed field of view |
| Sound | None |
| Assets | None were loaded |

It ran at the display limit of 60 FPS, so there was room for more detail.

## Progress

| Phase | State | Where |
|---|---|---|
| 1 Audit | Done | This page |
| 2 Assets | Done | `pnpm assets:build`, `tools/assets/assets.json`, `apps/web/public/assets/licences.json` |
| 3 Lighting | Done, tuning continues. No ambient occlusion | `visual/sky.ts` |
| 4 Roads | Asphalt, cracks, paint, crossings, kerbs, footpaths, signals, manholes and reflectors are in. Speed breakers are not | `visual/surfaces.ts`, `tools/city/hydcity/dress.py` |
| 5 Buildings | 12 styles on real footprints | `visual/buildings.ts` |
| 6 Terrain and plants | Ground, grass, trees, rocks and lake are in. The ground is still flat | `visual/grass.ts`, `visual/scatter.ts` |
| 7 Hyderabad | Bridge, Telugu and English signs, autos, food carts, bus stops, poles and billboards are in | `visual/bridge.ts`, `visual/furniture.ts` |
| 8 Vehicles | Car and motorcycle models, lights, body movement and engine sound are in | `visual/vehicles.ts`, `game/sound.ts` |
| 9 Camera | Close, far and inside views on C | `game/camera.ts` |
| 10 Performance | Low, medium and high presets, automatic resolution. Full benchmark pending | `visual/quality.ts` |
| 11 Validation | Two rounds of pictures inspected. Owner review pending | `node scripts/compare.mjs <folder>` in `apps/web` |

## Estimated or verified

- **From the map:** road positions, building footprints, the lake outline and the bridge line.
- **Published:** the 233.85 m main span.
- **Estimated:** tower and cable shapes (drawn from photos), every building's style, height, colour and sign, and the position of every tree, rock, lamp, stall, parked vehicle and pole. No building is a verified landmark model.

## Missing assets

| Wanted | What the game does |
|---|---|
| Walking person | Original jointed figure |
| Indian street lamp, power pole, road sign, billboard | Original geometry |
| Hyderabad buildings | Generated on the real footprints |
| Banyan tree | Left out. The leaf format of the chosen model could not be converted |
| Indian car models | A concept car to drive and generic parked cars |

A download that fails at run time is named on screen and nothing is drawn in its place.

## Known gaps

- Outside the finished area, buildings use a plain window pattern and there are no plants or street furniture.
- Trees, rocks, parked vehicles and street furniture have no collision.
- Footpaths look raised, but the physics is flat.
- Without a graphics card the game falls back to the plain look.
