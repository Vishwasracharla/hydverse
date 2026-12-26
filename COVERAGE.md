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
| Jubilee Hills to the Check Post, and Banjara Hills Road No. 2 and 10 | Built on 27 December 2026. Nobody who knows the area has checked it |
| Khajaguda, Manikonda, Narsingi, Kokapet and the Shaikpet flyover | Not built. About 35 raised roads need heights set by hand |
| Kothaguda and Kondapur flyovers | Not started |
| Tank Bund | Next. Needs a decision on how to join it to this area |
| Old City, Secunderabad, other neighbourhoods, rest of the Outer Ring Road | Not started |

The built area is 43 square km, with about 888 km of road lines counting each side of a divided road.

Every part has generated building fronts, footpaths, trees and street objects. A further 24,338 real building outlines beyond the edge are drawn as a distant skyline that cannot be reached.

See GEOGRAPHIC_ACCURACY.md for measured checks and HYDERABAD_DATA_AUDIT.md for all thirteen neighbourhoods.

## Accuracy by kind

| | From the source | Estimated |
|---|---|---|
| Road position and connections | All 14,461 road pieces, one-way rules and 30 turn bans. Another 3 bans are described incompletely and are not enforced | None |
| Which road passes over which | All crossings. The order at Gachibowli Junction is confirmed by press reports | None |
| Ground height | A 30 m satellite ground model. The game's ground differs from it by 1.5 m on average (root mean square) and by up to 17 m beside cuttings and steep roads | Shape between the 30 m points |
| Heights of flyovers and underpasses | None | All 25 decks, set by hand and checked for clearance and slope |
| Road widths | 1,062 pieces, all but 3 from lane counts, and 170 limited by the measured gap to the opposite side | 11,819 pieces from road type, and 1,410 local streets narrowed to fit between mapped buildings |
| Building outlines | 47,530 buildings: 26,886 from OpenStreetMap and 20,644 added from Google and Microsoft. 10,050 were trimmed and 1,085 left out where estimated road widths overlap them | |
| Building heights | 268 recorded, 2 corrected by hand, and 33,112 read from a 2023 satellite estimate that is too low for tall towers | 14,148, from footprint size |
| Building looks | Cyber Towers, Raidurg station and Inorbit Mall follow freely licensed photographs. Their sizes are partly estimated | All others |
| Metro | Track and ten station positions | Height, piers and station halls. 107 spans have no pier |

The metro counts treat each track separately, so real gaps are fewer. Footpaths, most trees, signs and street objects are placed by rule, not surveyed. The full list of gaps is in `maps/hyd-bridge/source.json`.

## Before calling an area done

1. `pnpm map:build` passes all checks, and a fresh download gives the same map.
2. A named route through the area drives cleanly in simulation.
3. `pnpm bench --route=<name>` passes on the owner's laptop.
4. Someone who knows the area recognizes it and finds the turns right.
