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

Three zones of about 1 km² each have full street detail: the cable bridge, HITEC City with Cyber Towers, and Mindspace with Raidurg station. Elsewhere buildings are plain and there are no trees or street objects.

See GEOGRAPHIC_ACCURACY.md for measured checks and HYDERABAD_DATA_AUDIT.md for all thirteen neighbourhoods.

## Accuracy by kind

| | From the source | Estimated |
|---|---|---|
| Road position and connections | All 9,825 road pieces, one-way rules and 10 turn bans. Another 9 bans run along a connecting road and are not enforced | None |
| Which road passes over which | All crossings. The order at Gachibowli Junction is confirmed by press reports | None |
| Ground height | A 30 m satellite ground model. The game's ground differs from it by 1.5 m on average (root mean square) and by up to 17 m beside cuttings and steep roads | Shape between the 30 m points |
| Heights of flyovers and underpasses | None | All 25 decks, set by hand and checked for clearance and slope |
| Road widths | 869 pieces, nearly all from lane counts, and 133 limited by the measured gap to the opposite side | 8,027 pieces from road type, and 796 local streets narrowed to fit between mapped buildings |
| Building outlines | 28,854 buildings: 14,904 from OpenStreetMap and 13,950 added from Google and Microsoft. 5,068 were trimmed and 769 left out where estimated road widths overlap them | |
| Building heights | 235 recorded, and 18,279 read from a 2023 satellite estimate that is too low for tall towers | 10,297, from footprint size |
| Building looks | Cyber Towers and Raidurg station follow public domain photographs. Their sizes are partly estimated | All others |
| Metro | Track and five station positions | Height, piers and station halls. 56 spans have no pier |

The metro counts treat each track separately, so real gaps are fewer. Footpaths, trees, signals and signs exist only in the three finished zones. The full list of gaps is in `maps/hyd-bridge/source.json`.

## Before calling an area done

1. `pnpm map:build` passes all checks, and a fresh download gives the same map.
2. A named route through the area drives cleanly in simulation.
3. `pnpm bench --route=<name>` passes on the owner's laptop.
4. Someone who knows the area recognizes it and finds the turns right.
