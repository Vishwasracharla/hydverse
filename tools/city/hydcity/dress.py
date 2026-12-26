"""Street detail for the areas marked detailTiles: kerbs, footpaths, paint, shores, footprints and prop positions.

Visual only. It never changes the tiles, the collision surfaces or the map hash.
"""
from __future__ import annotations

import json
import math
import multiprocessing
import os
import random
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from shapely import prepare, unary_union
from shapely.geometry import LineString, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.strtree import STRtree

from .mesh import fill, polygons
from .roads import MAJOR
from .terrain import SHORE

KERB = 0.15
FOOTPATH = 2.4
STREETS = MAJOR | {"tertiary", "tertiary_link", "secondary", "secondary_link", "primary", "primary_link"}


def lines(g):
    if g.is_empty:
        return
    for part in getattr(g, "geoms", [g]):
        if hasattr(part, "geoms"):
            yield from lines(part)
        elif part.geom_type in ("LineString", "LinearRing") and part.length > 0.5:
            yield part


def flat(tris: np.ndarray) -> list[int]:
    """Centimetres, to keep the file small."""
    return np.round(tris.reshape(-1) * 100).astype(int).tolist()


def ribbon(line, half: float):
    """Strip along a line."""
    return line.buffer(half, cap_style="flat", join_style="mitre", mitre_limit=2)


def wear(ground, streets, low, zone, terrain, crossings, seed: str) -> dict:
    """Repairs, tar seams and tyre marks, as thin dark or pale shapes. Generated, not surveyed."""
    dark, tar, shapes = [], [], random.Random(f"wear {seed}")
    for e in ground:
        line = LineString(e.points)
        if line.length < 14 or not line.intersects(zone):
            continue
        busy = e in streets
        s = shapes.uniform(4, 30)
        while s < line.length - 6:
            p, q = (np.array(line.interpolate(v).coords[0]) for v in (s, s + 0.5))
            d = (q - p) / max(1e-6, np.linalg.norm(q - p))
            r = np.array([-d[1], d[0]])
            roll, off = shapes.random(), shapes.uniform(-1, 1) * max(0.3, e.width / 2 - 1.8)
            if not zone.contains(Point(*p)) or low.distance(Point(*p)) < 7:
                pass
            elif roll < 0.42:  # A patch of newer tarmac with a sealed edge
                w, l = shapes.uniform(0.5, 1.3), shapes.uniform(0.8, 3.4)
                c = p + r * off
                box = Polygon([c - r * w - d * l, c + r * w - d * l, c + r * w + d * l, c - r * w + d * l])
                dark.append(box)
                tar.append(box.buffer(0.05, join_style="mitre").difference(box.buffer(-0.02)))
            elif roll < 0.82:  # A sealed crack that wanders along or across the lane
                along = shapes.random() < 0.6
                n, c, pts = shapes.randint(4, 8), p + r * off * 0.6, []
                for k in range(n):
                    side = shapes.uniform(-0.3, 0.3)
                    pts.append(c + (d * k * 1.1 + r * side if along else r * (k - n / 2) * min(1.0, e.width / n * 0.8) + d * side))
                tar.append(LineString(pts).buffer(0.035, cap_style="flat"))
            elif busy:  # A trench cut straight across for a pipe
                tar.append(LineString([p - r * (e.width / 2 - 0.4), p + r * (e.width / 2 - 0.4)]).buffer(shapes.uniform(0.18, 0.4), cap_style="flat"))
            s += shapes.uniform(12, 40) if busy else shapes.uniform(9, 30)
    for e, p, d in crossings:  # Braking marks before the stop line
        r = np.array([-d[1], d[0]])
        for k in range(shapes.randint(1, 3)):
            off, l, bend = shapes.uniform(-1, 1) * max(0.3, e.width / 2 - 1.6), shapes.uniform(3, 9), shapes.uniform(-0.3, 0.3)
            for side in (-0.75, 0.75):
                a = p + d * 4 + r * (off + side)
                dark.append(LineString([a, a + d * l / 2 + r * bend * 0.3, a + d * l + r * bend]).buffer(0.09, cap_style="flat"))
    p, c = [], []
    for tone, all_ in enumerate((dark, tar)):
        tris = terrain.drape([g for s in all_ for g in polygons(s.intersection(zone))], 0.022 + tone * 0.004)
        p.append(tris)
        c += [3 + tone] * len(tris)
    return {"p": flat(np.concatenate(p)), "c": c}


ARROW = {
    "through": [[(-0.07, 0), (0.07, 0), (0.07, 3), (0.28, 3), (0, 4.4), (-0.28, 3), (-0.07, 3)]],
    "left": [[(-0.07, 0), (0.07, 0), (0.07, 2.6), (-0.45, 3.3), (-0.45, 3.8), (-1.0, 3.0), (-0.45, 2.3), (-0.45, 2.8), (-0.07, 2.3)]],
}
ARROW["right"] = [[(-x, y) for x, y in ARROW["left"][0]]]


def arrows(streets, low, zone) -> list:
    """Turn arrows, only on the lanes where the source records them."""
    out = []
    for e in streets:
        lanes = [l.split(";") for l in e.tags.get("turn:lanes", "").split("|")] if e.oneway else []
        line = LineString(e.points)
        if not any(set(l) & {"through", "left", "right", "slight_left", "slight_right"} for l in lanes) or line.length < 30:
            continue
        s = line.length - 24
        p, q = (np.array(line.interpolate(v).coords[0]) for v in (s, s + 0.5))
        d = (q - p) / max(1e-6, np.linalg.norm(q - p))
        r = np.array([-d[1], d[0]])
        for k, lane in enumerate(lanes):  # Listed from the left.
            c = p + r * (-e.width / 2 + e.width * (k + 0.5) / len(lanes))
            if not zone.contains(Point(*c)) or low.distance(Point(*c)) < 2:
                continue
            for turn in lane:
                for ring in ARROW.get(turn.replace("slight_", ""), []):
                    out.append(Polygon([c + r * x + d * y for x, y in ring]).buffer(0))
    return out


def heading(rail: list, p: dict) -> list[float]:
    """Direction of the track above a pier."""
    line = min(rail, key=lambda l: l.distance(Point(p["x"], p["z"])))
    s = min(max(line.project(Point(p["x"], p["z"])), 1), line.length - 1)
    a, b = (np.array(line.interpolate(v).coords[0]) for v in (s - 1, s + 1))
    return [round(float(v), 3) for v in (b - a) / np.linalg.norm(b - a)]


def zone_plan(config: dict) -> list[dict]:
    """Splits the whole map into small zones. The cable bridge stays in one piece."""
    tiles = {(x, z) for b in config["tiles"] for x in range(b["minX"], b["maxX"] + 1) for z in range(b["minZ"], b["maxZ"] + 1)}
    zones = []
    for t in config.get("detailZones", []):
        own = {(x, z) for x, z in tiles if t["minX"] <= x <= t["maxX"] and t["minZ"] <= z <= t["maxZ"]}
        tiles -= own
        zones.append({**t, "tiles": sorted(own)})
    size = config.get("detailSize", 0)
    groups = defaultdict(list)
    for x, z in sorted(tiles) if size else ():
        groups[x // size, z // size].append((x, z))
    for (i, k), own in sorted(groups.items()):
        xs, zs = [p[0] for p in own], [p[1] for p in own]
        zones.append({"id": f"{i}_{k}", "minX": min(xs), "maxX": max(xs), "minZ": min(zs), "maxZ": max(zs), "tiles": own})
    return zones


_shared: tuple = ()


def _dress_one(t: dict) -> dict:
    ctx, folder, marks = _shared
    return dress_zone(ctx, t, folder / t["file"], marks)


def dress(ctx: dict, folder: Path, registry: dict) -> None:
    """One file per finished zone, so the game loads only the zones near the player."""
    for old in folder.glob("dress-*.json"):
        old.unlink()
    zones = [{**t, "file": f"dress-{t['id']}.json"} for t in zone_plan(ctx["config"])]
    marks = {m["building"]: m for m in registry["landmarks"] if m.get("building")}
    global _shared
    _shared = (ctx, folder, marks)
    # Each zone is independent, so they are built side by side in copies of this process. The slow ones go first.
    with multiprocessing.get_context("fork").Pool(max(1, (os.cpu_count() or 2) - 2), maxtasksperchild=8) as pool:
        done = pool.map(_dress_one, sorted(zones, key=lambda t: -len(t["tiles"])), chunksize=1)
    total = Counter()
    for d in done:
        total.update(d)
    print("dress", len(zones), "zones", dict(total))
    zones = [{k: v for k, v in t.items() if k != "tiles"} for t in zones]
    (folder / "dress.json").write_text(json.dumps({"zones": zones, "landmarks": registry["landmarks"]}, separators=(",", ":"), ensure_ascii=False), "utf8")


def dress_zone(ctx: dict, t: dict, out: Path, marks: dict) -> dict:
    terrain = ctx["terrain"]
    s = ctx["config"]["tileSize"]
    zone = unary_union([box(x * s, z * s, (x + 1) * s, (z + 1) * s) for x, z in t["tiles"]])
    share = len(t["tiles"]) / 16  # Limits were chosen for a zone of sixteen tiles.
    around = zone.buffer(30, join_style="mitre")
    near = lambda g: g.intersection(around)
    seeded = random.Random("dress" if t["id"] == "bridge" else t["id"])
    mapped = {k: [p for p in (ctx["proj"].local(lon, lat) for _, lon, lat in v) if zone.contains(Point(*p))] for k, v in ctx["points"].items()}
    mapped = defaultdict(list, mapped)
    edges = [e for e in ctx["edges"] if around.intersects(LineString(e.points))]
    ground = [e for e in edges if e.way not in ctx["elevated"]]
    roads = near(ctx["ground_roads"])
    lake, decks, low = near(ctx["lake"]), near(ctx["decks"]), near(ctx["low_decks"])
    houses = [f for f in ctx["footprints"] if zone.contains(f[2].representative_point())]
    # A mapped station outline is used where there is one. The other halls are estimates along the track.
    halls = []
    for h in ctx["metro"]["halls"] if ctx["metro"] else []:
        if zone.contains(Point(h["x"], h["z"])):
            found = next((b for b in ctx["stations"] if b[2].distance(Point(h["x"], h["z"])) < 40), None)
            halls.append({**h, "id": found[0] if found else None, "shape": found[2] if found else h["hall"]})
    walls = [f[2] for f in ctx["footprints"] if f[2].intersects(around)]  # A house over the edge of the zone still blocks what is here.
    built = unary_union(walls) if walls else box(0, 0, 0, 0)
    rim = zone.boundary

    strip = lambda e, extra: LineString(e.points).buffer(e.width / 2 + extra, cap_style="flat", join_style="round", quad_segs=4)
    streets = [e for e in ground if e.tags["highway"] in STREETS]
    major = unary_union([strip(e, 0) for e in streets])
    # Footpaths follow the main streets and stop at side roads, decks, water and walls.
    path = major.buffer(FOOTPATH, quad_segs=3).difference(unary_union([roads, low.buffer(0.4), lake.buffer(0.6), built.buffer(0.15)]))
    path = path.buffer(-0.45, quad_segs=2).buffer(0.45, quad_segs=2).intersection(zone)  # Drops slivers.
    path = unary_union([p for p in polygons(path) if p.area > 9])
    meshes: dict[str, dict] = {"footpath": {"p": flat(terrain.drape(path, KERB))}}

    kerb, colour = [], []
    for p in polygons(path):
        p = orient(p, 1.0)
        for ring in (p.exterior, *p.interiors):
            n = max(3, round(ring.length))
            pts = np.array([ring.interpolate(i / n, normalized=True).coords[0] for i in range(n + 1)])
            i = 0
            while i < n:
                # One-metre pieces beside streets, for the paint. Longer ones where the edge is straight and plain.
                j = i + 1
                if roads.distance(Point(*pts[i])) > 0.9:
                    while j < min(n, i + 4) and LineString([pts[i], pts[j + 1 if j < n else j]]).distance(Point(*pts[j])) < 0.03:
                        j += 1
                a, b, i = pts[i], pts[j], j
                if rim.distance(Point(*(a + b) / 2)) < 0.02:
                    continue  # The footpath carries on in the next zone.
                d = (b - a) / max(1e-6, np.linalg.norm(b - a))
                inward = np.array([-d[1], d[0]])
                mid = (a + b) / 2 - inward * 0.3
                paint = roads.distance(Point(*mid)) < 0.35
                h, w = KERB + 0.03, 0.2
                A, B, C, D = a, b, b + inward * w, a + inward * w
                v = lambda q, y: [q[0], y + terrain.ground(q[0], q[1]), q[1]]
                # Outer face, top, and a low inner face
                kerb += [[v(A, 0), v(A, h), v(B, h)], [v(A, 0), v(B, h), v(B, 0)], [v(A, h), v(D, h), v(C, h)], [v(A, h), v(C, h), v(B, h)]]
                colour += [(1 + j % 2) if paint else 0] * 4
    meshes["kerb"] = {"p": flat(np.array(kerb)), "c": colour}

    # Solid edge lines, broken where side roads join because the roads are merged first.
    inner = roads.buffer(-0.32, quad_segs=3)
    white = [ribbon(g, 0.06) for g in lines(inner.boundary.intersection(major.buffer(0.1)).intersection(zone)) if g.length > 4]
    # Zebra crossings and stop lines before junctions of main streets.
    at = defaultdict(list)
    for e in ground:
        at[e.a].append((e, e.points))
        at[e.b].append((e, e.points[::-1]))
    zebra, crossings, stops = arrows(streets, low, zone), [], []

    def stripes(e, p, d, stop: bool):
        r = np.array([-d[1], d[0]])
        crossings.append(Point(*p))
        for k in np.arange(-e.width / 2 + 0.6, e.width / 2 - 0.4, 1.0):
            zebra.append(ribbon(LineString([p + r * k - d * 1.5, p + r * k + d * 1.5]), 0.25))
        if stop:
            stops.append((e, p, d))
            zebra.append(ribbon(LineString([p + d * 3.2 - r * (e.width / 2 - 0.5), p + d * 3.2 + r * (e.width / 2 - 0.5)]), 0.16))

    # Crossings the source records come first. The rest are placed before junctions and are estimates.
    for x, z in mapped["crossing"]:
        here = Point(x, z)
        for e in ground:
            line = LineString(e.points)
            if e.width >= 5 and line.length > 1 and line.distance(here) < 1:
                v = min(max(line.project(here), 0.0), line.length - 0.5)
                p, q = (np.array(line.interpolate(w).coords[0]) for w in (v, v + 0.5))
                stripes(e, p, (q - p) / max(1e-6, np.linalg.norm(q - p)), False)
                break
    drawn = len(crossings)
    for node, ends in sorted(at.items(), key=lambda k: str(k[0])):
        if len(ends) < 3:
            continue
        for e, pts in ends:
            line = LineString(pts)
            if e not in streets or line.length < 26 or e.width < 6:
                continue
            p, q = (np.array(line.interpolate(v).coords[0]) for v in (13, 14))
            d, here = q - p, Point(*p)
            if not zone.contains(here) or low.distance(here) < 8 or any(here.distance(c) < 32 for c in crossings):
                continue
            r = np.array([-d[1], d[0]])
            clear = LineString([p - r * (e.width / 2 + 1.5), p + r * (e.width / 2 + 1.5)])
            if clear.intersection(roads).length > e.width + 1.6:
                continue  # A wide mouth, not a plain street.
            stripes(e, p, d, True)
    meshes["paint"] = {"p": flat(np.concatenate([terrain.drape(white, 0.035), terrain.drape(zebra, 0.045)]))}

    meshes["wear"] = wear(ground, streets, low, zone, terrain, stops, f"{zone.bounds[0]:.0f},{zone.bounds[1]:.0f}")

    # The lake bed slopes down from the shore instead of dropping as a wall.
    shore = []
    steps = [(0, 0.0), (1.2, -0.7), (3.4, -2.6), (6.5, -4.9), (10, -7.2)] if terrain.flat else [(0, SHORE), (1.4, 0.05), (3.4, -0.7), (6.5, -1.6), (10, -2.6)]
    for (d0, y0), (d1, y1) in zip(steps, steps[1:]):
        band = lake.buffer(-d0, quad_segs=2).difference(lake.buffer(-d1, quad_segs=2)).intersection(zone).segmentize(6)
        tris = fill(band, 0)
        edge = lake.boundary
        for tri in tris:
            for v in tri:
                k = min(1, max(0, (edge.distance(Point(v[0], v[2])) - d0) / (d1 - d0)))
                bump = 0.35 * math.sin(v[0] * 0.7) * math.cos(v[2] * 0.6) if d0 + k > 0.2 else 0
                v[1] = y0 + (y1 - y0) * k + bump
                if not terrain.flat:
                    v[1] = terrain.ground(v[0], v[2]) if d0 + k < 1e-3 else v[1] - 0.5 * bump + terrain.level(v[0], v[2], 0)
        shore.append(tris)
    meshes["shore"] = {"p": flat(np.concatenate([np.zeros((0, 3, 3)), *shore]))}

    props: dict[str, list] = defaultdict(list)
    put = lambda kind, x, z, turn=0.0, scale=1.0, y=0.0: props[kind].append([round(x, 2), round(y + terrain.ground(x, z), 2), round(z, 2), round(turn, 3), round(scale, 3)])
    soil = zone.difference(unary_union([roads.buffer(0.2), path, lake, low.buffer(0.5), built.buffer(0.6)]))
    # Where grass may grow. Only used to place it, never drawn.
    meshes["grass"] = {"p": flat(terrain.drape(soil.buffer(-0.5, quad_segs=1).simplify(0.35)))}
    under = decks.buffer(1)
    tall_ok = soil.difference(unary_union([roads.buffer(3), under.buffer(3.5), built.buffer(3)]))
    bush_ok = soil.difference(unary_union([roads.buffer(0.8), built.buffer(0.5)]))
    for g in (tall_ok, bush_ok, soil, path, under):
        prepare(g)

    # Trees and lamps line the main streets.
    trees: list[Point] = []

    def tree(x, z, gap, kinds=("raintree", "raintree", "jacaranda", "palm")):
        p = Point(x, z)
        if not tall_ok.contains(p) or any(abs(q.x - x) < gap and q.distance(p) < gap for q in trees):
            return False
        trees.append(p)
        kind = seeded.choice(kinds)
        put(kind, x, z, seeded.uniform(0, 6.28), seeded.uniform(0.8, 1.35))
        return True

    for x, z in mapped["tree"]:
        tree(x, z, 2.5)
    lamps: list[Point] = []
    for x, z in mapped["lamp"]:
        near_street = min(streets, key=lambda e: LineString(e.points).distance(Point(x, z)), default=None)
        if near_street is not None and not roads.contains(Point(x, z)):
            q = LineString(near_street.points)
            q = q.interpolate(q.project(Point(x, z)))
            lamps.append(Point(x, z))
            put("lamp", x, z, math.atan2(q.x - x, q.y - z), 1, KERB if path.contains(Point(x, z)) else 0)
    for e in streets:
        line = LineString(e.points)
        for side in (-1, 1):
            for v in np.arange(6, line.length, 5.5):
                p, q = (np.array(line.interpolate(w).coords[0]) for w in (v, min(line.length, v + 0.5)))
                if np.linalg.norm(q - p) < 0.1:
                    continue
                d = (q - p) / np.linalg.norm(q - p)
                r = np.array([-d[1], d[0]]) * side
                edge = p + r * (e.width / 2)
                lamp = Point(*(edge + r * 0.5))
                turn = math.atan2(-r[0], -r[1])  # Faces the road
                if path.contains(lamp) and all(lamp.distance(o) > 27 for o in lamps) and not under.contains(lamp):
                    lamps.append(lamp)
                    put("lamp", lamp.x, lamp.y, turn, 1, KERB)
                elif seeded.random() < 0.75:
                    w = edge + r * (FOOTPATH + 1.6 + seeded.random() * 1.5)
                    tree(*w, 8.5)
                if seeded.random() < 0.6:
                    w = edge + r * (FOOTPATH + 0.7 + seeded.random() * 0.8)
                    if bush_ok.contains(Point(*w)):
                        put("bush", *w, seeded.uniform(0, 6.28), seeded.uniform(0.5, 1.0))
    # Street furniture on the footpath, facing the road
    spots: list[Point] = [*lamps, *crossings]
    every = {"busstop": (170, 1), "foodcart": (110, 1), "utilitybox": (90, 1), "trashcan": (70, 1), "sign": (75, 1), "billboard": (190, 0)}
    if mapped["busstop"]:
        every.pop("busstop")  # The source records where they stand.
    for x, z in mapped["busstop"]:
        street = min(streets, key=lambda e: LineString(e.points).distance(Point(x, z)), default=None)
        if street is None or LineString(street.points).distance(Point(x, z)) > 25:
            continue
        line = LineString(street.points)
        v = min(max(line.project(Point(x, z)), 0.0), line.length - 0.5)
        p, q = (np.array(line.interpolate(w).coords[0]) for w in (v, v + 0.5))
        d = (q - p) / max(1e-6, np.linalg.norm(q - p))
        sides = [np.array([d[1], -d[0]])] + ([] if street.oneway else [np.array([-d[1], d[0]])])
        r = min(sides, key=lambda r: math.dist(p + r, (x, z)))
        w = p + r * (street.width / 2 + 1.5)
        if path.contains(Point(*w)):
            spots.append(Point(*w))
            put("busstop", *w, math.atan2(-r[0], -r[1]), 1, KERB)
    # Clipped hedges on the dividers, with a loose bush here and there. [x, y, z, x, y, z] for each stretch
    for e in streets:
        line = LineString(e.points)
        last = None
        for v in np.arange(3, line.length - 3, 2.6) if e.oneway else ():
            p, q = (np.array(line.interpolate(w).coords[0]) for w in (v, v + 0.5))
            d = (q - p) / max(1e-6, np.linalg.norm(q - p))
            r = np.array([-d[1], d[0]])
            w = p + r * (e.width / 2 + 0.8)
            if path.contains(Point(*w)) and roads.distance(Point(*(p + r * (e.width / 2 + 4.2)))) < 0.6 and all(Point(*w).distance(c) > 5 for c in crossings):
                if seeded.random() < 0.12:
                    put("bush", *w, seeded.uniform(0, 6.28), seeded.uniform(0.28, 0.45), KERB)
                here = [round(float(w[0]), 2), round(float(terrain.ground(*w)) + KERB, 2), round(float(w[1]), 2)]
                if last and math.dist(last, here) < 4:
                    props["hedge"].append([*last, *here])
                last = here
            else:
                last = None
    for e in streets:
        line = LineString(e.points)
        for v in np.arange(9, line.length - 5, 9):
            p, q = (np.array(line.interpolate(w).coords[0]) for w in (v, v + 0.5))
            d = (q - p) / max(1e-6, np.linalg.norm(q - p))
            r = np.array([d[1], -d[0]])  # The left kerb
            for kind in seeded.sample(sorted(every), len(every)):
                gap, on_path = every[kind]
                w = p + r * (e.width / 2 + (1.5 if on_path else FOOTPATH + 2.4))
                spot = Point(*w)
                if not (path if on_path else tall_ok).contains(spot.buffer(0.7 if kind != "busstop" else 0.75)):
                    continue
                if any(spot.distance(o) < 5 for o in spots) or any(math.hypot(o[0] - w[0], o[2] - w[1]) < gap for o in props[kind]):
                    continue
                spots.append(spot)
                put(kind, *w, math.atan2(-r[0], -r[1]), 1, KERB if on_path else 0)
                break
    # Traffic signals stand beside the stop lines.
    places = [Point(*p) for p in mapped["signal"]]
    for node, ends in sorted(at.items(), key=lambda k: str(k[0])):
        if places and (not any(Point(*ends[0][1][0]).distance(q) < 28 for q in places) or any(math.hypot(o[0] - ends[0][1][0][0], o[2] - ends[0][1][0][1]) < 26 for o in props["signal"])):
            continue
        main = [(e, p) for e, p in ends if e in streets and LineString(p).length > 26 and e.b == node]
        if len(ends) < 3 or not main or not any(Point(*main[0][1][0]).distance(c) < 40 for c in crossings) and not places:
            continue
        e, pts = main[0]
        p, q = (np.array(LineString(pts).interpolate(v).coords[0]) for v in (11, 12))
        d = p - q
        w = p + np.array([d[1], -d[0]]) * (e.width / 2 + 0.7)
        if path.contains(Point(*w)):
            put("signal", *w, math.atan2(-d[0], -d[1]), 1, KERB)
    # Poles and wires along the lanes
    for e in ground:
        if e in streets or e.width < 4 or len(props["pole"]) > 60 * share:
            continue
        line, previous = LineString(e.points), None
        for v in np.arange(8, line.length, 32):
            p, q = (np.array(line.interpolate(w).coords[0]) for w in (v, min(line.length, v + 0.5)))
            d = (q - p) / max(1e-6, np.linalg.norm(q - p))
            w = p + np.array([d[1], -d[0]]) * (e.width / 2 + 0.8)
            if soil.contains(Point(*w)) and not under.contains(Point(*w)):
                put("pole", *w, math.atan2(d[0], d[1]))
                if previous is not None:
                    props["wire"].append([round(float(x), 2) for a in (previous, w) for x in (a[0], terrain.ground(*a), a[1])])
                previous = w
            else:
                previous = None

    # Open ground: scattered trees, scrub, and granite, thicker by the water.
    x0, z0, x1, z1 = zone.bounds
    # Granite outcrops, which the hills around the lake are known for, stand well away from streets.
    outcrop_ok = soil.difference(unary_union([roads.buffer(11), under.buffer(8), built.buffer(8)]))
    prepare(outcrop_ok)
    outcrops: list[Point] = []
    for _ in range(round(1500 * share)):
        p = Point(seeded.uniform(x0, x1), seeded.uniform(z0, z1))
        if len(outcrops) >= 46 * share or not outcrop_ok.contains(p) or any(p.distance(o) < 24 for o in outcrops):
            continue
        outcrops.append(p)
        for i in range(seeded.randint(3, 6)):
            a, r = seeded.uniform(0, 6.28), (0 if i == 0 else seeded.uniform(2, 6))
            size = seeded.uniform(3.2, 5) if i == 0 else seeded.uniform(1.4, 3)
            put(seeded.choice(("boulder", "slab", "boulders")), p.x + r * math.cos(a), p.y + r * math.sin(a), seeded.uniform(0, 6.28), size, -0.3)
    outcrop_zone = unary_union([o.buffer(5) for o in outcrops])
    tall_ok = tall_ok.difference(outcrop_zone)
    prepare(tall_ok)
    for _ in range(round(9500 * share)):
        x, z = seeded.uniform(x0, x1), seeded.uniform(z0, z1)
        p = Point(x, z)
        if not soil.contains(p):
            continue
        wet = lake.distance(p)
        roll = seeded.random()
        if roll < (0.26 if wet < 30 else 0.16):
            tree(x, z, 7.5, ("raintree", "jacaranda", "palm") if wet < 40 else ("raintree", "raintree", "jacaranda"))
        elif roll < 0.62 and bush_ok.contains(p):
            put("bush", x, z, seeded.uniform(0, 6.28), seeded.uniform(0.6, 1.5))
        elif roll < 0.8:
            put("shrubs", x, z, seeded.uniform(0, 6.28), seeded.uniform(0.7, 1.5))
        elif roll < (0.93 if wet < 45 else 0.84) and tall_ok.contains(p) and not under.contains(p):
            put(seeded.choice(("boulders", "boulder", "slab")), x, z, seeded.uniform(0, 6.28), seeded.uniform(0.8, 2.6), -0.1)
    # Grass tufts and rocks along the shore
    for g in lines(lake.boundary.intersection(zone)):
        for v in np.arange(0, g.length, 2.2):
            q = g.interpolate(v)
            x, z = q.x + seeded.uniform(-3, 3), q.y + seeded.uniform(-3, 3)
            p = Point(x, z)
            if soil.contains(p):
                put("shrubs" if seeded.random() < 0.6 else "bush", x, z, seeded.uniform(0, 6.28), seeded.uniform(0.6, 1.3))
            elif lake.contains(p) and seeded.random() < 0.55:
                put(seeded.choice(("boulders", "boulder", "slab")), x, z, seeded.uniform(0, 6.28), seeded.uniform(0.7, 1.9), -0.55 * lake.boundary.distance(p) - 0.15)

    # Parked vehicles stand on open ground beside streets, never on the road.
    park_ok = soil.difference(unary_union([roads.buffer(FOOTPATH + 0.6), built.buffer(1.2), under, *[q.buffer(1.6) for q in trees]])).buffer(-1.0)
    prepare(park_ok)
    parked: list[Point] = []
    for e in ground:
        line = LineString(e.points)
        for v in np.arange(5, line.length, 3.2):
            p, q = (np.array(line.interpolate(w).coords[0]) for w in (v, min(line.length, v + 0.5)))
            d = (q - p) / max(1e-6, np.linalg.norm(q - p))
            for side in (-1, 1):
                w = p + np.array([-d[1], d[0]]) * side * (e.width / 2 + FOOTPATH + 3.2)
                spot = Point(*w)
                if len(parked) > 130 * share or seeded.random() > 0.42 or not park_ok.contains(spot) or any(spot.distance(o) < 2.9 for o in parked):
                    continue
                parked.append(spot)
                roll = seeded.random()
                kind = "auto" if roll < 0.28 else "moto" if roll < 0.55 else "traffic"
                put(kind, *w, math.atan2(-d[0], -d[1]) + side * 1.2 + seeded.uniform(-0.12, 0.12), 1)
    # Manholes sit near the kerb.
    for e in streets:
        line = LineString(e.points)
        for v in np.arange(20, line.length - 5, 48):
            p, q = (np.array(line.interpolate(w).coords[0]) for w in (v, v + 0.5))
            d = (q - p) / max(1e-6, np.linalg.norm(q - p))
            w = p + np.array([d[1], -d[0]]) * (e.width / 2 - 1.3)
            if roads.contains(Point(*w)) and not low.contains(Point(*w)):
                put("manhole", *w, 0, 1, -0.045)

    street_lines = [LineString(e.points) for e in streets]
    if not street_lines:  # Lanes only. Fronts face the nearest lane, or north where there is none.
        street_lines = [LineString(e.points) for e in ground] or [LineString([(-1e5, -1e6), (1e5, -1e6)])]
    index = STRtree(street_lines)
    buildings, kinds = [], Counter()
    sources = {r["source"]: r["from"] for r in ctx["records"]}
    for source, tags, shape, height, area, base, lowest, look in houses:
        mark = marks.get(source)
        kinds[look["kind"]] += 1
        for p in polygons(shape):
            outline = orient(p.simplify(0.15), 1.0)
            rings = [[[round(x, 2), round(z, 2)] for x, z in ring.coords[:-1]]
                     for ring in (outline.exterior, *outline.interiors)]
            c = p.representative_point()
            near_line = street_lines[int(index.nearest(c))]
            q = near_line.interpolate(near_line.project(c))
            buildings.append({
                "id": source, "ring": rings[0], "h": round(height, 2), "y": base, "low": lowest, **look,
                "name": tags.get("name"), "street": [round(q.x, 1), round(q.y, 1)], "from": sources[source], **({"te": tags["name:te"]} if "name:te" in tags else {}), **({"landmark": mark["id"]} if mark else {}), **({"courtyards": rings[1:]} if len(rings) > 1 else {}),
            })
    chains = {
        c.id: {k: [[round(float(x), 2), round(float(h), 2), round(float(z), 2)] for (x, z), h in zip(side, y)] for k, side, y in (("left", c.left, c.left_y), ("right", c.right, c.right_y))} | {"lift": [round(float(v), 2) for v in c.rel]}
        for c in ctx["chains"].values() if c.footprint.intersects(zone)
    }
    spec = ctx["fixes"].get("cableBridge")
    rail = [LineString(l) for l in ctx["metro"]["lines"]] if ctx["metro"] else []
    data = {
        "tiles": [list(p) for p in t["tiles"]],
        "meshes": meshes, "buildings": buildings, "props": props,
        "stations": [{"id": h["id"], "name": h["name"], "te": h["te"], "ring": [[round(x, 2), round(z, 2)] for x, z in h["shape"].exterior.coords[:-1]], "y": h["y"], "landmark": marks.get(h["id"], {}).get("id") if h["id"] else None} for h in halls],
        "rail": [[[round(x, 2), round(ctx["fixes"]["metro"]["railY"] + terrain.deck(x, z), 2), round(z, 2)] for x, z in (g if terrain.flat else g.segmentize(12)).coords] for l in rail for g in lines(l.intersection(zone))], "railY": ctx["fixes"].get("metro", {}).get("railY", 0),
        "piers": [[round(p["x"], 2), round(p["z"], 2), *heading(rail, p), p["y"], p["head"]] for p in (ctx["metro"]["piers"] if ctx["metro"] else []) if zone.contains(Point(p["x"], p["z"]))],
        "crossingsFromSource": drawn,
        **({"bridge": {"chains": chains, "pylons": ctx["pylons"], "cablesPerSide": spec["cablesPerSide"], "mainSpan": spec["mainSpan"]}} if spec and any(zone.contains(Point(p["x"], p["z"])) for p in ctx["pylons"]) else {}),
    }
    out.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False), "utf8")
    return {"MB": out.stat().st_size / 1e6, **{f"{k} triangles": len(v["p"]) // 9 for k, v in meshes.items()}, **kinds, **{k: len(v) for k, v in props.items()}}
