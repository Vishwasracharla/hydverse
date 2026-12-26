# Map coverage

What the compiled map holds, what is measured and what is estimated. Update it with every new area. This is not an exact copy of Hyderabad.

## Areas

| Area | State |
|---|---|
| Durgam Cheruvu Cable Bridge and Jubilee Hills Road 45 | Built (M1) |
| Madhapur, Mindspace, HITEC City, Cyber Towers | Built (M6, stage 1) |
| Bio-Diversity junction | Built (M6, stage 2). The upper flyover can only be entered legally from outside the map |
| Gachibowli Junction, with the Gachibowli, Shilpa Layout and PJR flyovers | Built (M6, stage 2) |
| Financial District and Nanakramguda | Built (M6, stage 2) |
| Kothaguda, Kondapur and Shaikpet flyovers | Not started |
| Tank Bund | Next. Needs a decision on how to join it to this area |
| Old City, Secunderabad, other neighbourhoods, rest of the Outer Ring Road | Not started |

The built area is two joined blocks of about 4 by 4 km (31 square km), with about 625 km of road lines counting each side of a divided road.

## Accuracy by kind

| | From the source | Estimated |
|---|---|---|
| Road position and connections | All 9,825 road pieces, one-way rules and turn bans | None |
| Which road passes over which | All crossings. The order at Gachibowli Junction is confirmed by press reports | None |
| Heights of flyovers and underpasses | None | All 25 decks, set by hand and checked for clearance and slope |
| Road widths | 991 pieces, nearly all from lane counts | 8,834 pieces, from road type |
| Building outlines | 15,556 buildings. 3,987 were trimmed and 119 left out where estimated road widths overlap them | |
| Building heights | 235 (222 from floors, 13 with a tagged height) | 15,321, from footprint size |
| Building looks | None | All. Landmarks such as Cyber Towers and the Financial District offices are plain blocks |
| Metro | Track and five station positions | Height, piers and station halls. 113 spans have no pier |

The metro counts treat each track separately, so real gaps are fewer. Footpaths, trees, signals and signs are not built. The full list of gaps is in `maps/hyd-bridge/source.json`.

## Before calling an area done

1. `pnpm map:build` passes all checks, and a fresh download gives the same map.
2. A named route through the area drives cleanly in simulation.
3. `pnpm bench --route=<name>` passes on the owner's laptop.
4. Someone who knows the area recognizes it and finds the turns right.
