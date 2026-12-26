"""Checks against the source. A failed check fails the build."""
from __future__ import annotations

import math

import numpy as np
import shapely
from shapely.geometry import LineString, Point
from shapely.strtree import STRtree

from .roads import MAJOR

MIN_CLEARANCE = 4.8
MAX_GRADE = 0.09


def run(ctx: dict) -> dict:
    results: list[dict] = []

    def check(name: str, passed: bool, detail) -> None:
        results.append({"name": name, "passed": bool(passed), "detail": detail})

    edges, chains, nodes, ways = ctx["edges"], ctx["chains"], ctx["nodes"], ctx["ways"]
    proj, terrain = ctx["proj"], ctx["terrain"]

    lon, lat = proj.lonlat(*proj.local(78.395, 17.43))
    check("projection-round-trip", abs(lon - 78.395) < 1e-9 and abs(lat - 17.43) < 1e-9, [lon, lat])

    for name, path in ctx["paths"].items():
        check(f"route-{name}", path is not None, {
            "metres": round(sum(edges[i].length for i, _ in path)) if path else None,
            "ways": list(dict.fromkeys(edges[i].way for i, _ in path)) if path else None,
        })
        if path:
            legal = all(f or not edges[i].oneway for i, f in path)
            joined = all(
                (edges[i].b if f else edges[i].a) == (edges[j].a if g else edges[j].b)
                for (i, f), (j, g) in zip(path, path[1:])
            )
            check(f"route-{name}-legal", legal and joined, "one-way and node connectivity")

    # Control points: compiled deck centreline against raw source nodes.
    worst = 0.0
    for c in chains.values():
        for way in c.ways:
            for n in ways[way]["nodes"]:
                if not ctx["region"].contains(Point(nodes[n])):
                    continue
                worst = max(worst, c.line.distance(Point(nodes[n])))
    check("deck-matches-source", worst < 0.01, {"worstMetres": round(worst, 4)})

    grades = {c.id: round(float(np.max(np.abs(np.diff(c.heights) / np.diff(c.s)))), 4) for c in chains.values()}
    check("grade", max(grades.values()) <= MAX_GRADE, grades)
    ends = {c.id: [round(float(c.rel[0]), 3), round(float(c.rel[-1]), 3)] for c in chains.values()}
    check("chains-touch-ground", all(min(abs(a), abs(b)) < 0.01 for a, b in ends.values()), ends)

    # Where roads meet they must be at one height, or a car would hit a step.
    at = {}
    for e in edges:
        for node, h in ((e.a, e.heights[0]), (e.b, e.heights[-1])):
            at.setdefault(node, []).append((round(float(h), 2), e.way))
    steps = [{"node": str(n), "heights": sorted(set(hs))} for n, hs in at.items() if max(hs)[0] - min(hs)[0] > 0.05]
    check("joined-roads-share-a-height", not steps, steps)

    # Overlapping decks either merge or pass well clear of each other.
    clashes = []
    listed = list(chains.values())
    for i, c in enumerate(listed):
        for d in listed[i + 1 :]:
            both = c.footprint.intersection(d.footprint)
            for part in getattr(both, "geoms", [both]):
                if part.area < 3:
                    continue
                spots = [part.representative_point(), *(Point(v) for v in part.exterior.coords)]
                p, gap = max(((q, abs(c.height_at(q.x, q.y) - d.height_at(q.x, q.y))) for q in spots), key=lambda t: t[1] if t[1] < MIN_CLEARANCE + 1.2 else -1)
                if 0.6 < gap < MIN_CLEARANCE + 1.2:
                    clashes.append({"chains": [c.id, d.id], "x": round(p.x), "z": round(p.y), "gap": round(gap, 2), "area": round(part.area, 1)})
    check("decks-do-not-collide", not clashes, clashes)

    lines = [LineString(e.points) for e in edges]
    tree = STRtree(lines)
    crossings, illegal = [], []
    for i, e in enumerate(edges):
        for j in tree.query(lines[i]):
            j = int(j)
            f = edges[j]
            if j <= i or {e.a, e.b} & {f.a, f.b} or not lines[i].crosses(lines[j]):
                continue
            p = lines[i].intersection(lines[j]).representative_point()
            h = [np.interp(l.project(p), [l.project(Point(q)) for q in g.points], g.heights) for l, g in ((lines[i], e), (lines[j], f))]
            gap = round(abs(h[0] - h[1]) - 1.2, 2)
            row = {"ways": [e.way, f.way], "x": round(p.x), "z": round(p.y), "clearance": gap}
            (crossings if e.way in ctx["elevated"] or f.way in ctx["elevated"] else illegal).append(row)
    check("stacked-clearance", crossings and all(c["clearance"] >= MIN_CLEARANCE for c in crossings), crossings)
    check("no-unexplained-ground-crossings", not illegal, illegal)

    if ctx["metro"]:
        rail = lambda p: ctx["fixes"]["metro"]["railY"] - 1.8 + terrain.deck(p.x, p.y)
        near = []
        for c in chains.values():
            for line in ctx["metro"]["lines"]:
                hit = c.line.intersection(LineString(line))
                if not hit.is_empty:
                    p = hit.representative_point()
                    near.append({"chain": c.id, "x": round(p.x), "z": round(p.y), "clearance": round(rail(p) - c.height_at(p.x, p.y), 2)})
        check("metro-clears-flyovers", all(n["clearance"] >= MIN_CLEARANCE for n in near), near)

    pits = ctx["pits"]
    if not pits.is_empty:
        fallen = sorted({edges[int(j)].way for j in tree.query(pits) if edges[int(j)].way not in ctx["elevated"] and lines[int(j)].intersection(pits).length > 0.5})
        check("no-road-over-an-open-underpass", not fallen, fallen)

    encroach = []
    for c in chains.values():
        own = {e.a for e in edges if e.way in c.ways} | {e.b for e in edges if e.way in c.ways}
        for k in range(len(c.s) - 1):
            if c.is_covered(k) or not 0.3 < max(abs(c.rel[k]), abs(c.rel[k + 1])) < MIN_CLEARANCE + 1.2:
                continue
            seg = LineString(c.points[k : k + 2])
            for j in tree.query(seg.buffer(12)):
                e = edges[int(j)]
                if e.way in ctx["elevated"]:
                    continue
                overlap = c.width / 2 + e.width / 2 - seg.distance(lines[int(j)])
                if overlap > 0.5 and not ({e.a, e.b} & own):
                    encroach.append((c.id, e.way, round(overlap, 1)))
    worst_by = {}
    for a, b, o in encroach:
        worst_by[(a, b)] = max(o, worst_by.get((a, b), 0))
    side = [{"chain": a, "way": b, "overlapMetres": o} for (a, b), o in sorted(worst_by.items())]
    ctx["report"]["groundRoadsUnderLowRamps"] = side

    if "cableBridge" in ctx["fixes"]:
        over = []
        for c in chains.values():
            wet = c.line.intersection(ctx["lake"])
            if not wet.is_empty:
                over.append({"chain": c.id, "metres": round(wet.length), "lowestDeck": round(min(c.height_at(*wet.interpolate(t, normalized=True).coords[0]) for t in (0, 0.5, 1)), 2)})
        check("bridge-crosses-water", over and all(o["lowestDeck"] > ctx["water_y"] + 5 for o in over), over)

    hits = 0
    for name, line in ctx["routes"].items():
        if line:
            corridor = LineString([(x, z) for x, _, z in line]).buffer(1.2)
            hits += sum(1 for p in [*ctx["piers"], *ctx["pylons"]] if corridor.distance(Point(p["x"], p["z"])) < 0.9 and _low(ctx, line, p))
    check("routes-clear-of-piers", hits == 0, hits)

    bad = []
    seams = 0
    size = ctx["config"]["tileSize"]
    for c in chains.values():
        seams += sum(1 for a, b in zip(c.points, c.points[1:]) if any(math.floor(a[k] / size) != math.floor(b[k] / size) for k in (0, 1)))
    # Float32 tile-local storage must return the same world point from both sides.
    for c in chains.values():
        for p in np.vstack([c.left, c.right]):
            q = np.round(p, 3)
            for k in (0, 1):
                t = math.floor(q[k] / size)
                back = [float(np.float32(q[k] - o * size)) + o * size for o in (t, t - 1)]
                if abs(back[0] - back[1]) > 1e-4:
                    bad.append(back)
    check("tile-seams", not bad, {"deckSeamsCrossed": seams, "mismatches": len(bad)})

    area = {}
    for layers in ctx["tiles"].layers.values():
        for name in ("floor", "water"):
            for tris, _, _ in layers.get(name, []):
                e1, e2 = tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0]
                area[name] = area.get(name, 0) + float(np.abs(e1[:, 0] * e2[:, 2] - e1[:, 2] * e2[:, 0]).sum() / 2)
    total = ctx["region"].area - ctx["pits"].area
    check("ground-has-no-holes", abs(area.get("floor", 0) + area.get("water", 0) - total) < 1, {"missingSquareMetres": round(total - sum(area.values()), 3)})

    if not terrain.flat:
        slopes = {}
        for kind, wanted in (("main", True), ("local", False)):
            g = [(abs(b - a) / d, d) for e in edges if e.way not in ctx["elevated"] and (e.tags["highway"] in MAJOR) == wanted
                 for p, q, a, b in zip(e.points, e.points[1:], e.heights, e.heights[1:]) if (d := math.dist(p, q)) > 4]
            slope, length = np.array(g).T
            order = np.argsort(slope)
            share = np.cumsum(length[order]) / length.sum()
            slopes[kind] = {"median": round(float(slope[order][np.searchsorted(share, 0.5)]), 3), "p99": round(float(slope[order][np.searchsorted(share, 0.99)]), 3), "steepest": round(float(slope.max()), 3)}
        check("ground-roads-can-be-driven", slopes["main"]["steepest"] < 0.12 and slopes["local"]["steepest"] < 0.2, slopes)
        ctx["report"]["groundRoadGrades"] = slopes
        # A building must reach down to the ground everywhere and must not sink into the hill.
        floats, deep = [], []
        for source, _, shape, height, _, base, low, _ in ctx["footprints"]:
            v = shapely.get_coordinates(shape.segmentize(6))
            g = terrain.ground(v[:, 0], v[:, 1])
            if g.min() < low - 0.5:
                floats.append(source)
            if g.max() - base > 1.6 or base > g.max() + 0.2:
                deep.append(source)
        check("buildings-meet-the-ground", not floats and not deep, {"floating": floats[:20], "buried": deep[:20], "steppedMoreThan2m": sum(f[5] - f[6] > 2 for f in ctx["footprints"])})
        # Drawn ground, roads and collision surfaces must be the same surface.
        off = 0.0
        for layers in ctx["tiles"].layers.values():
            for name in ("ground", "park", "road", "floor"):
                for tris, _, _ in layers.get(name, []):
                    c = tris.mean(1)
                    off = max(off, float(np.abs(c[:, 1] - terrain.ground(c[:, 0], c[:, 2])).max()))
        check("layers-share-one-surface", off < 0.02, {"mostApartMetres": round(off, 4)})

    m = ctx["fixes"].get("meetingPoint")
    if m:
        p = Point(m["x"], m["z"])
        inside = [s for s, t, g in ctx["areas"] if "building" in t and g.distance(p) < 3]
        road = ctx["ground_roads"].distance(p)
        water = ctx["lake"].distance(p)
        check("meeting-point-safe", not inside and road > 5 and 4 < water < 60, {"toRoad": round(road, 1), "toWater": round(water, 1), "buildings": inside})
    return {"passed": all(r["passed"] for r in results), "results": results}


def _low(ctx, line, p) -> bool:
    """True when the route is on the ground here, or on the deck beside a pylon."""
    near = min(line, key=lambda q: math.hypot(q[0] - p["x"], q[2] - p["z"]))
    return near[1] - ctx["terrain"].ground(near[0], near[2]) < 1 or "topY" in p
