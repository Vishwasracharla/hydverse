# Overnight progress

Read this first to continue. The branch is `feature/overnight-realism-v2`, stacked on `feature/terrain`.

## State of the backlog

| Section of the mission | State |
|---|---|
| 1 Protect the working game | Done. Every earlier build still runs on its own port |
| 2, 3 Performance and freezes | Done. No Ultra preset. No run longer than 90 seconds |
| 4 Study of other games and tools | Not done |
| 5 Terrain | First version done. No retaining walls or authored cliffs |
| 6 Building types | 23 types built, covering most of the 25 listed. Colleges share the school type, malls and commercial complexes share one type, and Irani cafes are ordinary cafes. Metro stations are models of their own |
| 7 Component library | Partly. Balconies, shutters, awnings, tanks, solar panels, AC units and walls exist. Far short of 250 |
| 8 Materials | Partly. No KTX2, marble or cladding sets |
| 9 Photo tool | Partly. The editor lists nearby photographs and lets a person assign them. No automatic sorting by content |
| 10 Landmarks | Models: Cyber Towers, Raidurg station, cable bridge, Inorbit Mall. Not Cyber Gateway or tiers 2 and 3; Waverock, Sattva and IKEA only have corrected fronts |
| 11 Roads | 3 turn bans left. Nine of twelve journeys driven. Trimmed buildings not reviewed one by one |
| 12 Road look | Mostly done. No bus bays or expansion joints. No speed breakers, because none are recorded |
| 13 Wider map | Jubilee Hills and Banjara Hills added. The south is blocked, see below |
| 14 Street life | Mostly done. No moving buses, tankers or transformers |
| 15 People | Walking, riding, idle and talking. Eight looks to choose from. No clothing choices, no enter and exit movements |
| 16 Traffic | Solo only. Cars, autos and bikes keep left and keep their distance. They ignore signals and never turn round. People never cross roads |
| 17 Graphics | Partly. No ambient occlusion, reflection probes or lamp light on the road |
| 18 Weather and time | Done, without puddles or lake ripples in rain |
| 19 Vehicles | Horn, solid trees and street objects done. Handling unchanged. Bridge lamps are not solid |
| 20 Sound | Built, never listened to by a person |
| 21 Multiplayer | Whisper, normal and shout done. Two real computers still untested |
| 22 Interface | Done |
| 23 Editor | Buildings only. Roads, ground and street objects are not editable there |
| 24 Experiments | Not started |

## Blocked

- **Khajaguda, Manikonda, Narsingi, Kokapet.** The source has 63 raised road pieces there, 35 on main roads, with no heights: Shaikpet flyover (2.8 km), the Outer Ring Road junction and Narsingi flyover among them. Each needs a height profile in `corrections.json`, checked against photographs. The map build refuses to run without them.
- **Building fronts.** No open source shows most of them. Street photographs with a free licence are needed.
- **Real-world check.** Needs a person who knows the roads.

## Next, in order

1. Owner's comments from playing.
2. Traffic that obeys signals, then people who cross.
3. Lamp light on roads at night, and trees for KBR National Park.
4. Heights for the southern flyovers, then the southern neighbourhoods.
5. Cyber Gateway, then Mindspace, from photographs.
6. A smaller map download. The compiled map is 366 MB.

## Known bugs

- Vehicles in traffic rarely overlap at junctions.
- One auto was drawn black once. Not reproduced.
- Changing place took 32 to 34 seconds twice while the laptop was busy. Not reproduced.
- Large guessed-height outlines give wide, low blocks.
- One server timing test can fail when the laptop is very busy; it passes alone.

## Commands

`pnpm dev` for editing, `pnpm map:edit` for buildings, `pnpm map:build` after a map change (10 to 12 minutes). Never edit in a folder that a running game is served from.
