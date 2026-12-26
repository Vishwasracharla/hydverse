# West Hyderabad data audit

Every number here is counted from the downloaded files by `hydcity.regional`. Nothing is estimated from memory. Area: latitude 17.375 to 17.485, longitude 78.315 to 78.460.

**In short:** building outlines and road lines are good enough to rebuild the area's layout. Road widths, facades and ground-level detail are not in any open dataset, so those need photographs or a survey.

OpenStreetMap has no boundaries for these neighbourhoods. Each building or road is counted under the nearest named place within 2.5 km, so the split between neighbourhoods is approximate. The whole-area row also includes places outside the thirteen.

## Buildings

| Region | Outlines | from OSM | from Google | from Microsoft | Recorded height | Recorded floors | Satellite height | Height guessed | With any reading |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Gachibowli | 4,611 | 2,641 | 1,785 | 185 | 4 | 71 | 2,729 | 1,807 | 60.8% |
| Madhapur | 6,082 | 3,604 | 2,171 | 307 | 1 | 56 | 3,980 | 2,045 | 66.4% |
| HITEC City | 5,783 | 2,318 | 3,021 | 444 | 0 | 59 | 3,321 | 2,403 | 58.4% |
| Financial District | 2,702 | 265 | 2,174 | 263 | 2 | 18 | 1,103 | 1,579 | 41.6% |
| Nanakramguda | 1,907 | 611 | 1,127 | 169 | 3 | 26 | 814 | 1,064 | 44.2% |
| Kokapet | 4,751 | 1,857 | 2,504 | 390 | 9 | 24 | 2,775 | 1,943 | 59.1% |
| Jubilee Hills | 5,841 | 3,144 | 2,402 | 295 | 1 | 12 | 3,988 | 1,840 | 68.5% |
| Banjara Hills | 7,923 | 3,499 | 4,118 | 306 | 2 | 12 | 6,346 | 1,563 | 80.3% |
| Raidurg | 5,023 | 2,445 | 2,255 | 323 | 1 | 10 | 3,442 | 1,570 | 68.7% |
| Kondapur | 6,506 | 3,818 | 2,368 | 320 | 1 | 18 | 4,317 | 2,170 | 66.6% |
| Khajaguda | 4,696 | 1,784 | 2,402 | 510 | 5 | 17 | 2,270 | 2,404 | 48.8% |
| Manikonda | 6,814 | 3,427 | 3,135 | 252 | 0 | 8 | 5,057 | 1,749 | 74.3% |
| Narsingi | 5,809 | 1,859 | 3,577 | 373 | 12 | 16 | 3,582 | 2,199 | 62.1% |
| **Whole area** | 247,285 | 131,355 | 104,636 | 11,294 | 73 | 689 | 178,284 | 68,239 | 72.4% |

- Outlines are after merging. 2,597 duplicates were removed and 13,809 overlaps trimmed.
- Google outlines sit about 5 m too far east here, and Microsoft's about 2 m east and 5 m south. They were moved to match before merging.
- 10 height tags were ignored because they hold floor counts.
- 1,594 buildings have a name. 3,881 stand more than 60 m from any mapped road, which points to missing lanes.

### How good are the satellite heights?

Compared with buildings whose height or floors are recorded. A minus sign means the satellite reads too low.

| Recorded | Size | Buildings | Typical error | Typical size of error |
| --- | --- | --- | --- | --- |
| tagged height | 0 to 12 m | 5 | +1.0 m | 1.5 m |
| tagged height | 12 to 30 m | 21 | -3.6 m | 4.6 m |
| tagged height | 30 to 60 m | 8 | -10.6 m | 12.3 m |
| tagged height | over 60 m | 31 | -24.3 m | 24.3 m |
| tagged floors | 0 to 12 m | 168 | +2.4 m | 2.9 m |
| tagged floors | 12 to 30 m | 335 | +1.0 m | 3.2 m |
| tagged floors | 30 to 60 m | 65 | +5.4 m | 8.7 m |
| tagged floors | over 60 m | 66 | -6.5 m | 12.4 m |

Low and mid-rise buildings are usable. From 30 to 60 m the results are mixed, and towers over 60 m read too low, so skylines such as Kokapet and the Financial District need recorded heights.

## Roads and photographs

| Region | Road ways | Length km | With width | With lanes | Service ways | Service km | With footpath tag | Named | Free photos | of which CC0 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Gachibowli | 1,079 | 130.7 | 0.1% | 18.4% | 449 | 51.0 | 0.5% | 27.7% | 652 | 65 |
| Madhapur | 1,002 | 126.1 | 0.0% | 14.0% | 349 | 31.2 | 0.2% | 31.3% | 346 | 173 |
| HITEC City | 1,208 | 141.5 | 0.0% | 10.0% | 449 | 39.6 | 0.6% | 25.0% | 255 | 145 |
| Financial District | 420 | 60.1 | 0.0% | 22.6% | 109 | 11.2 | 14.5% | 29.1% | 52 | 31 |
| Nanakramguda | 548 | 67.0 | 0.0% | 14.6% | 376 | 40.1 | 1.5% | 25.1% | 559 | 14 |
| Kokapet | 650 | 85.2 | 0.2% | 8.8% | 116 | 14.5 | 0.1% | 16.8% | 27 | 8 |
| Jubilee Hills | 594 | 83.4 | 0.0% | 9.8% | 111 | 7.5 | 0.0% | 52.4% | 41 | 8 |
| Banjara Hills | 990 | 104.3 | 0.0% | 9.3% | 202 | 13.6 | 2.5% | 22.9% | 107 | 23 |
| Raidurg | 743 | 89.6 | 0.0% | 11.7% | 58 | 6.1 | 0.0% | 23.0% | 18 | 1 |
| Kondapur | 1,121 | 137.5 | 0.0% | 5.5% | 358 | 35.7 | 3.4% | 23.1% | 617 | 465 |
| Khajaguda | 897 | 122.7 | 0.0% | 11.1% | 271 | 31.2 | 3.8% | 20.9% | 240 | 8 |
| Manikonda | 1,011 | 111.6 | 0.8% | 2.5% | 33 | 1.9 | 2.9% | 15.6% | 13 | 0 |
| Narsingi | 896 | 115.3 | 0.0% | 4.6% | 59 | 5.3 | 4.2% | 15.3% | 72 | 17 |
| **Whole area** | 30,843 | 3891.7 | 0.1% | 7.4% | 5,681 | 622.0 | 1.3% | 19.4% | 4,980 | 1,421 |

- Overture lists 59,662 segments (4,180 km), of which 60 have a width. Its counts also include paths for walking. 119.3 km come from another provider and are not in OpenStreetMap.
- Turn restrictions: 81. Junctions without one may still have a real ban.
- Free photos are geotagged files on Wikimedia Commons. 6 of the searches hit the service's limit, so real counts are higher.

## What the open data lacks

- Street objects are barely mapped: 120 signals, 131 crossings, 170 bus stops, 478 lamps and 476 trees in the whole area.
- No facades, materials, shop fronts, boundary walls or parking layouts.
- No bridge deck or flyover heights.
- Ground height: the Copernicus model (485 to 639 m here) measures the top of buildings and trees, on a 30 m grid. The game therefore uses the GEDTM30 ground model, which has them removed, and takes only lake levels from Copernicus.

## Sources, dates and licences

| Source | Used for | Date | Licence and duty |
|---|---|---|---|
| OpenStreetMap | Roads, buildings, names, places | Building edits from 2011 to 2026, half before 2015-07 | ODbL. Credit, and share an adapted database under the same licence |
| Overture Maps buildings and roads | Merged outlines, cross-check of roads | Release 2026-12-16.0 | ODbL. Credit "© OpenStreetMap contributors, Overture Maps Foundation" |
| Google Open Buildings v3 | Added outlines | Imagery processed May 2023. No date per building | CC BY 4.0 or ODbL. Used here under ODbL |
| Google Open Buildings 2.5D Temporal | Heights | 2023 | CC BY 4.0 or ODbL. Credit Copernicus Sentinel data |
| Microsoft building footprints | Added outlines | File uploaded 2026-02-23. No date per building | Its own page says CDLA Permissive 2.0. Overture says ODbL. Treated as ODbL |
| GEDTM30 v1.3.1 | Ground height in the game | Version 1.3.1 | CC BY 4.0. Credit OpenLandMap and OpenGeoHub |
| Copernicus DEM GLO-30 | Relief check and lake levels | Not read | Free under its own licence, with credit |
| OpenBuildingMap | Compared, not used | Not read | ODbL. Heights are mostly wide ranges |
| GlobalBuildingAtlas | Rejected | | Heights are non-commercial only |
| Telangana open data portal | Checked | | No building or road layer for Hyderabad was found |

The merged building file is a derived database, so it must stay under ODbL when shared. Have this reviewed before a public launch.

## Rights to imagery

| Provider | Can we build models from it? |
|---|---|
| Wikimedia Commons | Yes, following each photo's licence. This is the only source used so far |
| Google Maps, Street View, 3D Tiles | No. The terms forbid making content from it, including tracing and 3D models |
| Mappls RealView | Not without written permission. The website terms forbid derivative works, and no public licence or price for this use was found |
| Mapillary | Images are CC BY-SA, but the site terms are unclear for this use. Not used |
| KartaView | Terms could not be read. Not used |

**To get closer to the real street:** ask Mappls in writing for reconstruction rights, or take our own photographs along the route. Nothing has been bought.
