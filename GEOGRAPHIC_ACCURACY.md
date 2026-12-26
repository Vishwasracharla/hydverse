# Geographic accuracy

This checks that the game follows its map source. It cannot show that the source matches the street. Only a person who knows the area, or a survey, can do that.

## The eight test drives

| Drive | In the source | In the game | State |
| --- | --- | --- | --- |
| Cyber Towers to Raidurg Metro Station | 0.95 km | 0.95 km | Driven in simulation, same roads as the source |
| Raidurg Metro Station to Gachibowli Junction | 2.96 km | 2.96 km | Driven in simulation, same roads as the source |
| Gachibowli Junction to DLF bus stop | 1.11 km | 1.11 km | Driven in simulation, same roads as the source |
| Gachibowli Junction to Financial District | 5.2 km |  | Not yet. The legal way leaves the map (96% is inside) |
| Financial District to Kokapet | 3.97 km |  | Not yet. 2% is inside the map |
| Madhapur to Jubilee Hills Check Post | 3.67 km |  | Not yet. 75% is inside the map |
| Jubilee Hills Check Post to Banjara Hills | 3.04 km |  | Not yet. 0% is inside the map |
| Kondapur to HITEC City | 1.28 km | 1.25 km | Driven in simulation. Slightly different start or end road |

Distances are the shortest legal way in the full regional road network, and the same search inside the game map. Run `pnpm --filter @hydverse/sim exec vitest run test/laps-journeys` to repeat the drives.

## Roads

- Source roads inside the map: 625.3 km. Built: 625.3 km. Missing roads for cars: 0.
- 67,383 of 67,383 points along the mapped centre lines lie on the built road surface.
- On divided roads the opposite side is on the driver's right at 15,263 of 15,299 points, which agrees with driving on the left.
- Widths: 3 road pieces use a recorded width, 866 a lane count, 133 the measured gap to the opposite side, 796 an estimate constrained by nearby buildings, and 8,027 a typical width for their type. **Most widths are therefore estimates.**
- Roads cross on different levels without joining unless the source joins them. The build stops if two roads cross at ground level without a junction.
- Not built, because they are not for cars: 292 footway, 75 track, 45 path, 34 steps, 18 construction.

## Buildings

- 28,854 buildings, every one on a real outline. 13,950 come from Google or Microsoft.
- Heights: 235 recorded, 18,302 read from satellite, 10,317 guessed from size.
- 5,068 outlines were cut back and 769 left out because they overlapped an estimated road width. 0 still touch a road.
- Add `?inspect` to the game's address to colour buildings by where their height comes from. Orange means guessed.

## Known to be wrong

- Slopes come from a 30 m ground model. Hills and dips are there, but small banks, retaining walls and steps are not. Flyover heights are estimates.
- Fronts of buildings are generated, except for the models in `maps/hyd-bridge/landmarks.json`.
- Junction islands and turning lanes are only as detailed as the source.
