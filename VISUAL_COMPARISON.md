# Visual comparison

34 pairs from identical cameras are in `artifacts/overnight/comparison/`, with full-size pictures in `before/` and `after/`. Eleven more `after` pictures show places, times and weather that did not exist before. "Before" is commit 365d515. The folder is not in Git; `node apps/web/scripts/compare.mjs <name> --out=overnight --views=scripts/city-views.json` makes it again.

| Seen in the pictures | Before | After |
|---|---|---|
| Buildings outside three small zones | White boxes with one window pattern | 23 types with balconies, shops, roofs, tanks and aged paint |
| Roadsides there | Bare ground | Footpaths, painted kerbs, trees, grass, lamps, signs, hedges |
| Distance | Beige haze that hid the city | A clear skyline of 24,338 real building outlines beyond the drivable map |
| Inorbit Mall | A plain grey block | Its own model: round tower, curved white front, blue mast, poster panels |
| People | None on footpaths, a simple figure for the player | Eight kinds of walking, talking and riding people |
| Rain, mist, dusk, dawn, midday | Not available | Available |

## Still looks wrong

- Building fronts are generated. Only Cyber Towers, Inorbit Mall, Raidurg station and the cable bridge follow photographs of the whole building. Eight more have a colour or front pattern taken from photographs.
- Large outlines with a guessed height give a few very wide, low blocks.
- KBR National Park has too few trees for a forest.
- Trees are the same few models, and their leaves look flat close up.
- Repair patches on the road are plain rectangles.
- The red car's low roof does not fit a grown person, so nobody is drawn inside it.
- Street lamps light the ground beneath them, but not cars, people or walls.
