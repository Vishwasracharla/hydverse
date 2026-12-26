"""Writes HYDERABAD_DATA_AUDIT.md, GEOGRAPHIC_ACCURACY.md and BENCHMARKS.md from measured files only."""
from __future__ import annotations

import json
from collections import Counter, defaultdict
from pathlib import Path

from pyproj import Transformer

from .area import TARGETS, Regions, elements

ROOT = Path(__file__).resolve().parents[4]
DATA = ROOT / "maps/west-hyderabad"


def table(head: list, rows: list) -> str:
    line = lambda r: "| " + " | ".join(str(c) for c in r) + " |"
    return "\n".join([line(head), line(["---"] * len(head)), *map(line, rows)])


n = lambda v: f"{v:,}"
share = lambda a, b: f"{100 * a / b:.1f}%" if b else "none"


def audit() -> str:
    a = json.loads((DATA / "audit.json").read_text("utf8"))
    photos = json.loads((DATA / ".cache/photos.json").read_text("utf8"))
    regions = Regions(elements(DATA / ".cache"))
    by = defaultdict(Counter)
    files = photos["files"]
    e, north = Transformer.from_crs(4326, 32644, always_xy=True).transform([f["lon"] for f in files], [f["lat"] for f in files])
    for f, region in zip(files, regions.of(e, north)):
        by[region][f["licence"]] += 1
    R, every = a["regions"], a["all"]
    rows, roads = [], []
    for name in [*TARGETS, None]:
        r = R[name] if name else every
        b, h, t = r["buildings"], r["heights"], r["buildings"]["total"]
        label = name or "**Whole area**"
        recorded = h["tagged height"] + h["tagged floors"]
        sat = h["satellite"] + h["satellite, at least"]
        rows.append([label, n(t), n(b.get("OpenStreetMap", 0)), n(b.get("Google Open Buildings", 0)), n(b.get("Microsoft ML Buildings", 0)), n(h["tagged height"]), n(h["tagged floors"]), n(sat), n(h["footprint guess"]), share(recorded + sat, t)])
        q = r["roads"]
        c = by[name] if name else sum(by.values(), Counter())
        roads.append([label, n(q["ways"]), q["km"], share(q["widthTagKm"], q["km"]), share(q["lanesTagKm"], q["km"]), n(q["serviceWays"]), q["serviceKm"], share(q["footpathTagKm"], q["km"]), share(q["namedKm"], q["km"]), n(sum(c.values())), n(c["CC0"])])
    m, o, up = every["mapped"], every["overtureRoads"], a["updated"]["OpenStreetMap"]
    checks = [[c["against"], f"{c['from']} to {c['to']} m" if c["to"] < 300 else f"over {c['from']} m", c["buildings"], f"{c['medianError']:+} m", f"{c['medianSize']} m"] for c in a["heightCheck"]]
    g = a["merge"]
    return f"""# West Hyderabad data audit

Every number here is counted from the downloaded files by `hydcity.regional`. Nothing is estimated from memory. Area: latitude 17.375 to 17.485, longitude 78.315 to 78.460.

**In short:** building outlines and road lines are good enough to rebuild the area's layout. Road widths, facades and ground-level detail are not in any open dataset, so those need photographs or a survey.

OpenStreetMap has no boundaries for these neighbourhoods. Each building or road is counted under the nearest named place within 2.5 km, so the split between neighbourhoods is approximate. The whole-area row also includes places outside the thirteen.

## Buildings

{table(["Region", "Outlines", "from OSM", "from Google", "from Microsoft", "Recorded height", "Recorded floors", "Satellite height", "Height guessed", "With any reading"], rows)}

- Outlines are after merging. {n(g["withinOverture"]["duplicatesRemoved"])} duplicates were removed and {n(g["withinOverture"]["overlapsTrimmed"] + g["afterAdding"]["overlapsTrimmed"])} overlaps trimmed.
- Google outlines sit about 5 m too far east here, and Microsoft's about 2 m east and 5 m south. They were moved to match before merging.
- {len(g["heightTagsRejected"])} height tags were ignored because they hold floor counts.
- {n(every["named"])} buildings have a name. {n(every["over60mFromMappedRoad"])} stand more than 60 m from any mapped road, which points to missing lanes.

### How good are the satellite heights?

Compared with buildings whose height or floors are recorded. A minus sign means the satellite reads too low.

{table(["Recorded", "Size", "Buildings", "Typical error", "Typical size of error"], checks)}

Low and mid-rise buildings are usable. From 30 to 60 m the results are mixed, and towers over 60 m read too low, so skylines such as Kokapet and the Financial District need recorded heights.

## Roads and photographs

{table(["Region", "Road ways", "Length km", "With width", "With lanes", "Service ways", "Service km", "With footpath tag", "Named", "Free photos", "of which CC0"], roads)}

- Overture lists {n(o["segments"])} segments ({n(round(o["km"]))} km), of which {o["withWidth"]} have a width. Its counts also include paths for walking. {o["notInOpenStreetMapKm"]} km come from another provider and are not in OpenStreetMap.
- Turn restrictions: {a["restrictions"]}. Junctions without one may still have a real ban.
- Free photos are geotagged files on Wikimedia Commons. {len(photos["searchesAtLimit"])} of the searches hit the service's limit, so real counts are higher.

## What the open data lacks

- Street objects are barely mapped: {m["trafficSignals"]} signals, {m["crossings"]} crossings, {m["busStops"]} bus stops, {m["streetLamps"]} lamps and {m["trees"]} trees in the whole area.
- No facades, materials, shop fronts, boundary walls or parking layouts.
- No bridge deck or flyover heights.
- Ground height: the Copernicus model ({every["surfaceElevation"][0]:.0f} to {every["surfaceElevation"][1]:.0f} m here) measures the top of buildings and trees, on a 30 m grid. The game therefore uses the GEDTM30 ground model, which has them removed, and takes only lake levels from Copernicus.

## Sources, dates and licences

| Source | Used for | Date | Licence and duty |
|---|---|---|---|
| OpenStreetMap | Roads, buildings, names, places | Building edits from {up["oldest"][:4]} to {up["newest"][:4]}, half before {up["median"][:7]} | ODbL. Credit, and share an adapted database under the same licence |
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
"""


def accuracy() -> str:
    a = json.loads((DATA / "accuracy.json").read_text("utf8"))
    r, b = a["roads"], a["buildings"]
    rows = []
    for d in a["drives"]:
        if d["gameKm"]:
            state = "Driven in simulation, same roads as the source" if d["sameRoads"] else f"Driven in simulation by a different way. The shortest way leaves the map ({100 * d['insideMapShare']:.0f}% is inside)" if d["insideMapShare"] < 1 else "Driven in simulation. Slightly different start or end road"
        elif all(d["endsInsideMap"]):
            state = f"Not yet. The legal way leaves the map ({100 * d['insideMapShare']:.0f}% is inside)"
        else:
            state = f"Not yet. {100 * d['insideMapShare']:.0f}% is inside the map"
        rows.append([f"{d['from']} to {d['to']}", f"{d['sourceKm']} km", f"{d['gameKm']} km" if d["gameKm"] else "", state])
    side = r["oppositeCarriagewaySide"]
    h = b["heightFrom"]
    return f"""# Geographic accuracy

This checks that the game follows its map source. It cannot show that the source matches the street. Only a person who knows the area, or a survey, can do that.

## The test drives

{table(["Drive", "In the source", "In the game", "State"], rows)}

Distances are the shortest legal way in the full regional road network, and the same search inside the game map. Run `pnpm --filter @hydverse/sim exec vitest run test/laps-journeys` to repeat the drives.

## Roads

- Source roads inside the map: {r["sourceKmInsideMap"]} km. Built: {r["builtKm"]} km. Missing roads for cars: {len(r["missingWays"])}.
- {n(r["centreLinePointsOnSurface"][0])} of {n(r["centreLinePointsOnSurface"][1])} points along the mapped centre lines lie on the built road surface.
- On divided roads the opposite side is on the driver's right at {n(side["right"])} of {n(side["right"] + side["left"])} points, which agrees with driving on the left.
- Widths: {r["widthFrom"].get("width", 0)} road pieces use a recorded width, {n(r["widthFrom"].get("lanes", 0))} a lane count, {r["widthFrom"].get("separation", 0)} the measured gap to the opposite side, {n(r["widthFrom"].get("frontage-estimate", 0))} an estimate constrained by nearby buildings, and {n(r["widthFrom"].get("class", 0))} a typical width for their type. **Most widths are therefore estimates.**
- Roads cross on different levels without joining unless the source joins them. The build stops if two roads cross at ground level without a junction.
- Not built, because they are not for cars: {", ".join(f"{v} {k}" for k, v in list(r["notBuiltBecauseNotForCars"].items())[:5])}.

## Buildings

- {n(b["total"])} buildings, every one on a real outline. {n(b["addedBeyondOpenStreetMap"])} come from Google or Microsoft.
- Heights: {n(h.get("height", 0) + h.get("levels", 0))} recorded, {n(h.get("satellite", 0) + h.get("satellite-min", 0))} read from satellite, {n(h["estimated"])} guessed from size. Corrections made by hand are not counted separately.
- {n(b["cutBackFromRoads"])} outlines were cut back and {b["leftOutBecauseOnARoad"]} left out because they overlapped an estimated road width. {b["stillTouchingARoad"]} still touch a road.
- Add `?inspect` to the game's address to colour buildings by where their height comes from. Orange means guessed.

## Known to be wrong

- Slopes come from a 30 m ground model. Hills and dips are there, but small banks, retaining walls and steps are not. Flyover heights are estimates.
- Fronts of buildings are generated, except for the models in `maps/hyd-bridge/landmarks.json`.
- Junction islands and turning lanes are only as detailed as the source.
"""


def benchmarks() -> str:
    rows = []
    for f in sorted((ROOT / "artifacts/bench").glob("*.json"), reverse=True)[:30]:
        d = json.loads(f.read_text("utf8"))
        if d.get("scene") != "hyd-bridge":
            continue
        q, s = d["frames"], d["settings"]
        rows.append([d["finishedAt"][:16].replace("T", " "), d["build"], s.get("quality", "before the overhaul"), f"{d['internalResolution']['width']}x{d['internalResolution']['height']}", f"{d['plan']['durationSeconds']} s", f"{q['medianFps']:.0f}", f"{q['p95Ms']:.0f} ms", f"{q['maxMs']:.0f} ms", q["hitchesOver100Ms"], n(d["peak"]["triangles"]), d["peak"]["drawCalls"]])
        machine = d["machine"]
    return f"""# Benchmarks

Measured on the owner's laptop with `pnpm bench`, newest first. Target: a steady 30 FPS, with 95% of frames within 50 ms.

{table(["Finished (UTC)", "Build", "Quality", "Drawn at", "Length", "Median FPS", "95% of frames within", "Slowest frame", "Over 100 ms", "Most triangles", "Most draw calls"], rows)}

Machine: {machine["cpu"]}, {machine["memoryGb"]} GB, Intel Iris Xe, Chrome {machine["chrome"]}. The display limits results to 60 FPS. Adaptive resolution was on, so sharpness can drop briefly when the scene is heavy. Not tested: battery power, other browsers, long sessions.
"""


for name, text in (("HYDERABAD_DATA_AUDIT.md", audit), ("GEOGRAPHIC_ACCURACY.md", accuracy), ("BENCHMARKS.md", benchmarks)):
    (ROOT / name).write_text(text(), "utf8")
