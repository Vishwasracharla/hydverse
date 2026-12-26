# Overnight results

27 December 2026. Compared with commit `365d515`.

## Play it

http://localhost:5192/?route=corridor on the owner's laptop, while its server runs. After a restart, in `HYDverse-play-v6/apps/server`:

```sh
WEB_DIR=../../../HYDverse-overnight/artifacts/play/v6 PORT=5192 VOICE_PORT=5193 npx tsx src/main.ts
```

Earlier versions stay on ports 5180, 5182, 5184, 5186 and 5190. The one on 5190 is tonight's build before the map grew, and is the fallback.

## Finished

- Building fronts, footpaths, trees and street objects over the whole map, with 23 building types
- Inorbit Mall as its own model, and a skyline of real outlines beyond the map
- Jubilee Hills and Banjara Hills: 43 km² to drive, up from 31
- 30 turn bans enforced, up from 10
- Eight times of day, six kinds of weather, shared by the host in a room
- Walking people, eight characters, light traffic when playing alone
- Trees, posts, rocks and parked vehicles are solid
- Street sounds, horn, and whisper, normal and shout voice levels
- New driving display, loading screen, place picker, photo mode and developer panel
- A local editor for correcting buildings

What is partly done, blocked or not started, known bugs and next steps: [OVERNIGHT_PROGRESS.md](OVERNIGHT_PROGRESS.md).

## Evidence

| | Where |
|---|---|
| Speed | [PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md), [BENCHMARKS.md](BENCHMARKS.md) |
| Pictures | [VISUAL_COMPARISON.md](VISUAL_COMPARISON.md), `artifacts/overnight/` |
| Coverage, roads and buildings | [DATA_QUALITY_REPORT.md](DATA_QUALITY_REPORT.md), [GEOGRAPHIC_ACCURACY.md](GEOGRAPHIC_ACCURACY.md) |
| New assets and licences | [ASSET_LICENSES.md](ASSET_LICENSES.md) |
| Tests | STATUS.md, session 12 |

## Where the work is

| Part | Files |
|---|---|
| Map compiler | `tools/city/hydcity/` (`style.py`, `skyline.py`, `dress.py`, `roads.py`) |
| Map data | `maps/hyd-bridge/` |
| Drawing | `apps/web/src/visual/` |
| Game, sound, display | `apps/web/src/game/`, `apps/web/src/ui/` |
| Rooms and voice | `apps/server/`, `apps/voice/`, `packages/protocol/` |
| Vehicles, people, traffic | `packages/sim/` |
| Editor | `tools/editor/` |

Commit list: `git log --oneline 365d515..`
