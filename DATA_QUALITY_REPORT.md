# Data quality report

For map `hyd-bridge`, hash `2a39db23d82a`, built from OpenStreetMap as of 26 December 2026 and the merged building data described in HYDERABAD_DATA_AUDIT.md.

## Coverage

| | Before tonight | Now |
|---|---|---|
| Drivable map | 31 km² | 43 km² |
| Road lines, each side of a divided road counted | 625 km | 888 km |
| Buildings | 28,854 | 47,530 |
| Added areas | | Jubilee Hills to the Check Post, and Banjara Hills |

Of the thirteen neighbourhoods asked for, eight have at least their centre on the map: Madhapur, HITEC City, Raidurg, Gachibowli, Kondapur, Nanakramguda, Jubilee Hills and Banjara Hills. The Financial District is partly built; its mapped centre point lies just south of the edge. **Khajaguda, Manikonda, Narsingi and Kokapet are not built.** They need about 35 raised roads shaped by hand, including the Shaikpet flyover and the Outer Ring Road junctions, because no open source gives deck heights.

## Buildings

| Height comes from | Buildings |
|---|---|
| Satellite estimate, 2023 | 33,112 |
| A guess from footprint size | 14,148 |
| Recorded floors | 244 |
| Recorded height | 24 |
| A correction made by hand | 2 |

- 26,886 outlines are from OpenStreetMap. 20,644 were added from Google and Microsoft.
- 10,050 outlines were trimmed and 1,085 left out where the estimated road width overlaps them. That is about the same share as before. The real cause is almost always the road width: only 3 of 14,461 road pieces have a recorded width.
- Building type is recorded for few buildings. The rest are assigned by size, height, road and neighbourhood.

## Roads

- Every mapped road for cars in the area is built. One-way rules hold.
- Turn bans: 22 at single junctions and 8 along a connecting road are now enforced. Before tonight, bans along a connecting road were ignored. **Three are still not enforced** (relations 20080284, 21023496, 21513834), because the source does not describe them completely.
- Speed breakers: the source records none here, so none are drawn. Turn arrows are drawn only where the source records lanes.
- Repairs, cracks and tyre marks are generated, not surveyed.

## Test journeys

Each was driven by a simulated car on the shortest legal way in the source. That shows the roads connect. It does not show that they match the real city today.

| Journey | Connected | Driven |
|---|---|---|
| Cyber Towers to Raidurg | yes, 0.96 km | yes |
| Raidurg to Gachibowli | yes, 2.96 km | yes |
| Gachibowli to DLF | yes, 1.11 km | yes |
| Madhapur to Jubilee Hills | yes, 3.70 km | yes |
| Jubilee Hills to Banjara Hills | yes, 3.07 km | yes, with 0.3 s cutting the inside of one narrow corner |
| Kondapur to HITEC City | yes, 1.25 km | yes |
| Inorbit Mall to Durgam Cheruvu | yes, 2.78 km | yes |
| DLF to Kondapur | yes, 5.60 km. The real shortest way is 3.43 km but leaves the map | yes |
| Gachibowli to Nanakramguda | yes, 3.83 km | yes |
| Gachibowli to Financial District | end is off the map | no |
| Financial District to Kokapet | off the map | no |
| Kokapet to Narsingi | off the map | no |

Real-world verification: **none yet.** It needs someone who knows the roads.

## Ground

The game's ground differs from the 30 m source model by 1.6 m (root mean square), 3.3 m at the 95th percentile and 17 m at most, beside cuttings and steep roads. Flyover, underpass and metro heights are estimates. 107 metro spans have no pillar, counting each track separately.

## Correcting it

`pnpm map:edit` opens a local editor at http://localhost:5195. Pick a building to change its type, height, floors, front and colours, or to assign a photograph after looking at it. It saves `maps/hyd-bridge/buildings.json`, which every map build applies. Downloaded data is never changed. Road shapes, terrain points and street objects cannot be edited there yet; places can be flagged.
