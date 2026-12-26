# Map coverage

What the compiled map holds, what is measured and what is estimated. Update it with every new area. This is not an exact copy of Hyderabad.

## Areas

| Area | State |
|---|---|
| Durgam Cheruvu Cable Bridge and Jubilee Hills Road 45 | Built (M1) |
| Madhapur, Mindspace, HITEC City, Cyber Towers | Built (M6, stage 1) |
| Bio-Diversity junction | Partly built. The map ends west of it, and its flyovers can only be entered from outside the map |
| Gachibowli and the Financial District | Next |
| Tank Bund | Not started. Needs a decision on how to join it to this area |
| Old City, Secunderabad, other neighbourhoods, Outer Ring Road | Not started |

The built area is 3.8 by 4.1 km, with about 347 km of road lines counting each side of a divided road.

## Accuracy by kind

| | From the source | Estimated |
|---|---|---|
| Road position and connections | All 5,674 road pieces, one-way rules and turn bans | None |
| Which road passes over which | All crossings, including two underpass junctions | None |
| Heights of flyovers and underpasses | None | All 15 decks, set by hand and checked for clearance and slope |
| Road widths | 513 pieces, from lane counts | 5,161 pieces, from road type |
| Building outlines | 11,242 buildings. 3,099 were trimmed and 107 left out where estimated road widths overlap them | |
| Building heights | 121 (119 from floors, 2 measured) | 11,121, from footprint size |
| Building looks | None | All. Landmarks such as Cyber Towers are plain blocks |
| Metro | Track and five station positions | Height, piers and station halls. 113 spans have no pier |

The metro counts treat each track separately, so real gaps are fewer. Footpaths, trees, signals and signs are not built. The full list of gaps is in `maps/hyd-bridge/source.json`.

## Before calling an area done

1. `pnpm map:build` passes all checks, and a fresh download gives the same map.
2. A named route through the area drives cleanly in simulation.
3. `pnpm bench --route=<name>` passes on the owner's laptop.
4. Someone who knows the area recognizes it and finds the turns right.
