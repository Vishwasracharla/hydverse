# Overnight plan

Started 26 December 2026 from commit `365d515` on `feature/terrain`. Work happens on `feature/overnight-realism-v2` in its own folder. The games on ports 5180, 5182, 5184 and 5186 are separate copies and stay as they are.

| Order | Goal | How it is judged |
|---|---|---|
| 1 | Keep the working games | Their ports still answer with their old builds |
| 2 | Freezes | Done before this branch: programs are prepared behind the loading screen |
| 3 | Hills and slopes | Done before this branch: GEDTM30 ground heights in map, physics and drawing |
| 4 | Buildings | 23 types, neighbours that differ, pictures from fixed places |
| 5 | Landmarks | Inorbit Mall and Cyber Towers from photographs with a free licence |
| 6 | Roads | Turn bans along connecting roads, route tests |
| 7 | Light, materials, weather | Pictures at each time and weather |
| 8 | Street life | Footpaths, trees, lamps, signs and vehicles over the whole map |
| 9 | People and collisions | Walking, riding and solid street objects |
| 10 | Traffic | Solo play only, can be switched off |
| 11 | More area | Real buildings on the horizon first, then drivable tiles |
| 12 | Interface, sound, photo mode | Tried in a browser |
| 13 | Experiments | Only when the rest is stable |

Every step is committed on its own after it builds and has been looked at.
