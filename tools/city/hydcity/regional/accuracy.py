"""Compares the compiled game map with the uncut regional source. Writes maps/west-hyderabad/accuracy.json.

This shows whether the game follows its source. It cannot show whether the source matches the street.
"""
from __future__ import annotations

import gzip
import json
import sys
from collections import Counter
from pathlib import Path

import numpy as np
from shapely import prepare, unary_union
from shapely.geometry import LineString, Point, box

from ..build import compile_map, travel
from ..roads import CLASS_WIDTH, Router, build_graph
from ..source import load
from .area import elements

ROOT = Path(__file__).resolve().parents[4]


def main() -> None:
    folder = ROOT / "maps/hyd-bridge"
    game, config = load(folder, folder / ".cache/extract.json")
    fixes = json.loads((folder / "corrections.json").read_text("utf8"))
    ctx = compile_map(game, config, fixes, json.loads(gzip.decompress((folder / "buildings.json.gz").read_bytes())))
    proj, region = ctx["proj"], ctx["region"]

    source = elements(ROOT / "maps/west-hyderabad/.cache")
    nodes = {e["id"]: proj.local(e["lon"], e["lat"]) for e in source.values() if e["type"] == "node"}
    ways = {e["id"]: e for e in source.values() if e["type"] == "way" and "highway" in e.get("tags", {})}
    banned = []
    for r in source.values():
        t = r.get("tags", {})
        if r["type"] == "relation" and t.get("type") == "restriction" and t.get("restriction", "").startswith("no_"):
            m = {x["role"]: x["ref"] for x in r["members"]}
            if {"from", "via", "to"} <= m.keys():
                banned.append((m["from"], m["via"], m["to"]))
    edges, _ = build_graph(ways, nodes, box(-9000, -7000, 9000, 7000))
    router = Router(edges, banned)

    drives = []
    for j in fixes["journeys"]:
        ends = [proj.local(e[2], e[1]) for e in (j["from"], j["to"])]
        full, built = travel(edges, router, *ends), ctx["journeys"][j["id"]]
        km = lambda path, es: round(sum(es[i].length for i, _ in path) / 1000, 2) if path else None
        drives.append({
            "id": j["id"], "from": j["from"][0], "to": j["to"][0], "sourceKm": km(full, edges), "gameKm": km(built, ctx["edges"]),
            "endsInsideMap": [bool(region.contains(Point(*p))) for p in ends],
            "insideMapShare": round(sum(LineString(edges[i].points).intersection(region).length for i, _ in full) / sum(edges[i].length for i, _ in full), 3) if full else None,
            "sameRoads": sorted({edges[i].way for i, _ in full} ^ {ctx["edges"][i].way for i, _ in built}) == [] if full and built else None,
            "turns": len({edges[i].tags.get("name") for i, _ in full}) if full else None,
        })

    # Every source road that touches the map, against what was built
    have = {e.way for e in ctx["edges"]}
    want = {i: LineString([nodes[n] for n in w["nodes"] if n in nodes]) for i, w in ways.items() if w["tags"]["highway"] in CLASS_WIDTH and w["tags"].get("area") != "yes" and sum(n in nodes for n in w["nodes"]) > 1}
    prepare(region)
    inside = {i: l.intersection(region).length for i, l in want.items() if region.intersects(l)}
    missing = {i: round(v) for i, v in inside.items() if i not in have and v > 1}
    left_out = Counter(w["tags"]["highway"] for i, w in ways.items() if w["tags"]["highway"] not in CLASS_WIDTH and any(n in nodes and region.contains(Point(nodes[n])) for n in w["nodes"][:1]))

    # Centre lines must lie on the drawn surface.
    surface = unary_union([ctx["ground_roads"], ctx["decks"]]).buffer(0.05)
    prepare(surface)
    on = total = 0
    for e in ctx["edges"]:
        for v in np.arange(0, e.length, 10):
            total += 1
            on += surface.contains(LineString(e.points).interpolate(v))
    hits = sum(1 for _, _, shape, _, _ in ctx["footprints"] if ctx["ground_roads"].intersection(shape).area > 0.5) if len(ctx["footprints"]) < 60000 else None
    report = ctx["report"]
    out = {
        "map": config["snapshot"], "drives": drives,
        "roads": {
            "sourceKmInsideMap": round(sum(inside.values()) / 1000, 1), "builtKm": round(sum(e.length for e in ctx["edges"]) / 1000, 1), "missingWays": missing,
            "notBuiltBecauseNotForCars": dict(left_out.most_common()), "centreLinePointsOnSurface": [int(on), total],
            "widthFrom": report["roads"]["widthFrom"], "narrowedToFitTheirPair": len(report["roads"]["fitted"]["narrowed"]), "oppositeCarriagewaySide": report["roads"]["fitted"]["oppositeCarriagewaySide"],
        },
        "buildings": {**{k: v for k, v in report["buildings"].items() if not isinstance(v, list)}, "cutBackFromRoads": len(report["buildings"]["trimmedAwayFromRoads"]), "leftOutBecauseOnARoad": len(report["buildings"]["dropped"]), "stillTouchingARoad": hits},
    }
    (ROOT / "maps/west-hyderabad/accuracy.json").write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n", "utf8")
    print(json.dumps(out, ensure_ascii=False, indent=1)[:6000])


main()
