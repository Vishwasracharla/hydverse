# Performance report

Laptop: Intel Core i5-1135G7, Iris Xe graphics, 32 GB, Chrome 154, 1366×768, mains power, 60 Hz display. Benchmarks ran one at a time, but another copy of the game was open in a second Chrome window during the "after" runs, so those figures may be slightly pessimistic. The benchmark drives the car by itself along Cyber Towers to Raidurg. Figures are frames as shown on this display, which cannot exceed 60 a second.

## The ten-second freeze

**Cause:** the first frame made about 70 graphics programs one after another, which held the page for about 8.3 seconds. **Fix:** they are prepared behind the loading screen (branch `feature/terrain`, commit 365d515). It did not come back in the nine "after" benchmark runs kept in `artifacts/bench/`; the slowest frame in any of them was 0.2 seconds.

## Before and after

"Before" is commit 365d515, with hills and three finished zones. "After" is this branch: a finished city everywhere, 40% more area, people and a far skyline.

| Preset | Version | Length | Median FPS | p95 frame | Slowest frame | Over 100 ms |
|---|---|---|---|---|---|---|
| Medium | before | 90 s | 60 | 17 ms | 67 ms | 0 |
| Medium | after | 90 s | 60 | 17 ms | 100.1 ms | 1 |
| Low | before | 30 s | 60 | not kept | 50 ms | 0 |
| Low | after | 30 s | 60 | 17 ms | 17 ms | 0 |
| High | before | 30 s | 60 | 33 ms | 83 ms | 0 |
| High | after, as first built | 30 s | 51 | 83 ms | 200 ms | 17 |
| High | after, lightened | 30 s, twice | 60, 60 | 33, 33 ms | 167, 100 ms | 1, 0 |
| Medium, normal traffic (30 vehicles) | after | 30 s | 60 | 33 ms | 34 ms | 0 |
| Medium, in Jubilee Hills | after | 30 s | 60 | 33 ms | 50 ms | 0 |
| Medium, night with street lamps | after | 30 s | 60 | 33 ms | 67 ms | 0 |

High drew too much at first. Its shadows, detailed trees, grass, people and finished buildings now reach less far. There is no Ultra preset.

Peak load at Medium: 699 draw calls and 4.5 million triangles, including shadow passes.

## Server

20 simulated players in three rooms: room step p95 2.3 ms, 41% of one processor core, 479 MB, no lost connections. The smaller map before tonight needed 25% and 432 MB.

## Developer panel

Press F3 in the game. It shows current, median and 1% low FPS, a frame graph, active and waiting tiles, triangles, draw calls, textures, vehicles and people, the worker queue, memory, long frames and the likely cause of each. `pnpm bench` exports the same run as JSON to `artifacts/bench/`.

## Not measured

Battery power, other laptops, Firefox, sessions longer than two minutes at a stretch, and real internet connections.
