# Geographic accuracy

This checks that the game follows its map source. It cannot show that the source matches the street. Only a person who knows the area, or a survey, can do that.

## The test drives

| Drive | In the source | In the game | State |
| --- | --- | --- | --- |
| Cyber Towers to Raidurg Metro Station | 0.95 km | 0.95 km | Driven in simulation, same roads as the source |
| Raidurg Metro Station to Gachibowli Junction | 2.96 km | 2.96 km | Driven in simulation, same roads as the source |
| Gachibowli Junction to DLF bus stop | 1.11 km | 1.11 km | Driven in simulation, same roads as the source |
| Gachibowli Junction to Financial District | 5.2 km |  | Not yet. The legal way leaves the map (96% is inside) |
| Financial District to Kokapet | 3.97 km |  | Not yet. 2% is inside the map |
| Madhapur to Jubilee Hills Check Post | 3.67 km | 3.67 km | Driven in simulation, same roads as the source |
| Jubilee Hills Check Post to Banjara Hills | 3.04 km | 3.04 km | Driven in simulation, same roads as the source |
| Kondapur to HITEC City | 1.28 km | 1.25 km | Driven in simulation. Slightly different start or end road |
| Inorbit Mall to Durgam Cheruvu Cable Bridge | 2.77 km | 2.77 km | Driven in simulation, same roads as the source |
| DLF bus stop to Kondapur | 3.43 km | 5.6 km | Driven in simulation by a different way. The shortest way leaves the map (39% is inside) |
| Gachibowli Junction to Nanakramguda | 3.82 km | 3.82 km | Driven in simulation, same roads as the source |
| Kokapet to Narsingi | 3.34 km |  | Not yet. 0% is inside the map |

Distances are the shortest legal way in the full regional road network, and the same search inside the game map. Run `pnpm --filter @hydverse/sim exec vitest run test/laps-journeys` to repeat the drives.

## Roads

- Source roads inside the map: 887.8 km. Built: 887.8 km. Missing roads for cars: 0.
- 95,977 of 95,977 points along the mapped centre lines lie on the built road surface.
- On divided roads the opposite side is on the driver's right at 18,576 of 18,614 points, which agrees with driving on the left.
- Widths: 3 road pieces use a recorded width, 1,059 a lane count, 170 the measured gap to the opposite side, 1,410 an estimate constrained by nearby buildings, and 11,819 a typical width for their type. **Most widths are therefore estimates.**
- Roads cross on different levels without joining unless the source joins them. The build stops if two roads cross at ground level without a junction.
- Not built, because they are not for cars: 351 footway, 80 track, 63 path, 48 steps, 19 construction.

## Buildings

- 47,530 buildings, every one on a real outline. 20,644 come from Google or Microsoft.
- Heights: 269 recorded, 33,112 read from satellite, 14,149 guessed from size. Corrections made by hand are not counted separately.
- 10,050 outlines were cut back and 1085 left out because they overlapped an estimated road width. 0 still touch a road.
- Add `?inspect` to the game's address to colour buildings by where their height comes from. Orange means guessed.

## Known to be wrong

- Slopes come from a 30 m ground model. Hills and dips are there, but small banks, retaining walls and steps are not. Flyover heights are estimates.
- Fronts of buildings are generated, except for the models in `maps/hyd-bridge/landmarks.json`.
- Junction islands and turning lanes are only as detailed as the source.
