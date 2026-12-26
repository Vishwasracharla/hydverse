"""Compile the extract into tiles, a road graph and a manifest."""
from __future__ import annotations

import hashlib
import json
import math
import random
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from shapely import prepare, set_precision, unary_union
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import polygonize
from shapely.prepared import prep
from shapely.strtree import STRtree

from .mesh import face_up, fill, lift, polygons, prism, quads, walls
from .roads import MAJOR, Router, build_chains, build_graph, fit_widths, fit_local_streets, lane_count, turn_bans, unsupported_bans
from .source import Projection

FLOOR = 3.3
DECK_DEPTH = 1.2
BARRIER = 0.9
CEILING = 1.0
FORMAT = 1
PALETTE = [(222, 208, 184), (206, 190, 170), (190, 200, 198), (214, 180, 152), (184, 194, 176), (212, 213, 208), (196, 184, 200)]


def assemble(elements: list[dict], proj: Projection):
    nodes, ways, relations, bad = {}, {}, [], []
    for e in elements:
        if e["type"] == "node":
            nodes[e["id"]] = proj.local(e["lon"], e["lat"])
        elif e["type"] == "way" and ("tags" in e or e["id"] not in ways):
            ways[e["id"]] = e
        elif e["type"] == "relation":
            relations.append(e)

    areas = []  # (source id, tags, geometry)
    outers = set()

    def clean(source, tags, geometry):
        if not geometry.is_valid:
            bad.append(source)
            geometry = geometry.buffer(0)
        if geometry.area > 1:
            areas.append((source, tags, geometry))

    for r in relations:
        if r["tags"].get("type") != "multipolygon":
            continue
        rings = {"outer": [], "inner": []}
        for m in r["members"]:
            if m["type"] == "way" and m["ref"] in ways:
                pts = [nodes[n] for n in ways[m["ref"]]["nodes"] if n in nodes]
                if len(pts) > 1:
                    rings["inner" if m["role"] == "inner" else "outer"].append(LineString(pts))
                    if m["role"] != "inner":
                        outers.add(m["ref"])
        shell = unary_union(list(polygonize(unary_union(rings["outer"])))) if rings["outer"] else Polygon()
        holes = unary_union(list(polygonize(unary_union(rings["inner"])))) if rings["inner"] else Polygon()
        if shell.is_empty:
            bad.append(f"relation/{r['id']}")
        else:
            clean(f"relation/{r['id']}", r["tags"], shell.difference(holes))
    for i, w in sorted(ways.items()):
        tags = w.get("tags", {})
        if "highway" in tags or not tags or i in outers and "building" in tags:
            continue
        pts = [nodes[n] for n in w["nodes"] if n in nodes]
        if len(pts) >= 4 and w["nodes"][0] == w["nodes"][-1]:
            clean(f"way/{i}", tags, Polygon(pts))
    return nodes, ways, relations, areas, bad


def building_height(source: str, tags: dict, area: float) -> tuple[float, str]:
    try:
        return max(3.0, float(tags["height"].removesuffix("m").strip())), "height"
    except (KeyError, ValueError):
        pass
    try:
        return max(1.0, float(tags["building:levels"])) * FLOOR + 0.6, "levels"
    except (KeyError, ValueError):
        pass
    seeded = random.Random(source)
    low, high = (1, 2) if area < 60 else (2, 5) if area < 400 else (3, 6) if area < 1500 else (5, 12)
    return seeded.randint(low, high) * FLOOR + 0.6, "estimated"


class Tiles:
    def __init__(self, config: dict):
        self.size = config["tileSize"]
        # One block of tiles or several, so the area can grow without filling a rectangle.
        blocks = config["tiles"] if isinstance(config["tiles"], list) else [config["tiles"]]
        self.keys = sorted({(x, z) for t in blocks for z in range(t["minZ"], t["maxZ"] + 1) for x in range(t["minX"], t["maxX"] + 1)}, key=lambda k: (k[1], k[0]))
        self.blocks = blocks
        self.layers = {k: defaultdict(list) for k in self.keys}

    def bounds(self) -> Polygon:
        s = self.size
        return unary_union([box(t["minX"] * s, t["minZ"] * s, (t["maxX"] + 1) * s, (t["maxZ"] + 1) * s) for t in self.blocks])

    def square(self, key) -> Polygon:
        s = self.size
        return box(key[0] * s, key[1] * s, (key[0] + 1) * s, (key[1] + 1) * s)

    def key(self, x: float, z: float):
        s = self.size
        found = (math.floor(x / s), math.floor(z / s))
        if found in self.layers:
            return found
        return min(self.keys, key=lambda k: (max(k[0] * s - x, 0, x - (k[0] + 1) * s) ** 2 + max(k[1] * s - z, 0, z - (k[1] + 1) * s) ** 2, k))

    def add(self, key, layer: str, tris: np.ndarray, uv=None, color=None) -> None:
        if len(tris):
            self.layers[key][layer].append((tris, uv, color))

    def scatter(self, layer: str, tris: np.ndarray) -> None:
        """Gives each triangle to the one tile that holds its centre."""
        owners = defaultdict(list)
        for i, c in enumerate(tris.mean(1)):
            owners[self.key(c[0], c[2])].append(i)
        for key, index in owners.items():
            self.add(key, layer, tris[index])


def add_chain(tiles: Tiles, chain, others: list, no_piers) -> list[dict]:
    left, right, y = chain.left, chain.right, chain.heights
    up = lambda a, b, ya, yb: quads(lift(a[:-1], ya[:-1]), lift(b[:-1], yb[:-1]), lift(b[1:], yb[1:]), lift(a[1:], ya[1:]))
    top = y + 0.02
    tiles.scatter("deck", face_up(up(left, right, top, top)))
    # Low parts stand on a solid embankment, high parts are a slab.
    under = np.where(y < -0.02, y - 0.3, np.where(y < 2.2, -0.05, y - DECK_DEPTH))
    kerb = np.maximum(top, 0)  # Underpass walls rise to the ground.
    covered = np.array([chain.is_covered(k) for k in range(len(y) - 1)])
    side = lambda p, lo, hi: up(p, p, lo, hi)
    parts = [side(left, under, kerb), side(right, under, kerb)]
    slab = up(left, right, under, under)
    parts.append(np.concatenate([slab, slab[:, [0, 2, 1]]]))
    tiles.scatter("concrete", np.concatenate([parts[0], parts[0][:, [0, 2, 1]], parts[1], parts[1][:, [0, 2, 1]], parts[2]]))
    if chain.covered:
        both = np.concatenate([covered, covered])
        ceiling = up(left, right, np.full(len(y), -CEILING), np.full(len(y), -CEILING))[both]
        tiles.scatter("concrete", np.concatenate([ceiling, ceiling[:, [0, 2, 1]]]))
        for s in chain.covered:  # A wall over each mouth, so nobody drives off the road above.
            a, b = ([np.interp(s, chain.s, e[:, k]) for k in (0, 1)] for e in (left, right))
            corner = lambda p, h: np.array([[p[0], h, p[1]]])
            face = quads(corner(a, -CEILING), corner(b, -CEILING), corner(b, BARRIER), corner(a, BARRIER))
            tiles.scatter("barrier", np.concatenate([face, face[:, [0, 2, 1]]]))

    joined = [(o, o.footprint.buffer(-0.6)) for o in others if o.id != chain.id and o.footprint.intersects(chain.footprint)]
    for _, core in joined:
        prepare(core)
    for edge, sign in ((left, 1), (right, -1)):
        inward = (right - left) / np.linalg.norm(right - left, axis=1)[:, None] * sign
        face = edge + inward * 0.25
        open_side = np.array([
            abs(y[i]) < 0.4 or any(core.contains(Point(p)) and abs(o.height_at(*p) - y[i]) < 1.5 for o, core in joined)
            for i, p in enumerate(edge)
        ])
        keep = ~(open_side[:-1] | open_side[1:] | covered)
        wall = [side(edge, kerb, kerb + BARRIER), side(face, kerb, kerb + BARRIER), up(edge, face, kerb + BARRIER, kerb + BARRIER)]
        both = np.concatenate([keep, keep])
        solid = np.concatenate([w[both] for w in wall])
        if len(solid):
            tiles.scatter("barrier", np.concatenate([solid, solid[:, [0, 2, 1]]]))

    # Lane dashes: 3 m painted, 6 m clear.
    dashes = []
    at = lambda v, f: np.array([np.interp(v, chain.s, (chain.left + (chain.right - chain.left) * f)[:, k]) for k in (0, 1)])
    for s in np.arange(2, chain.s[-1] - 4, 9.0):
        width = np.linalg.norm(at(s, 1) - at(s, 0))
        lanes = max(1, min(chain.lanes, round(width / 3.4)))
        h0, h1 = np.interp([s, s + 3], chain.s, top) + 0.03
        for lane in range(1, lanes):
            f, half = lane / lanes, 0.07 / width
            corners = ((at(s, f - half), h0), (at(s, f + half), h0), (at(s + 3, f + half), h1), (at(s + 3, f - half), h1))
            dashes.append(quads(*[np.array([[p[0], h, p[1]]]) for p, h in corners]))
    if dashes:
        tiles.scatter("marking", face_up(np.concatenate(dashes)))

    lower = [o.footprint.buffer(1.3) for o in others if o.id != chain.id and o.line.crosses(chain.line)]
    piers, under = [], prep(unary_union(lower))
    for s in np.arange(15, chain.s[-1], 30.0):
        h = float(np.interp(s, chain.s, y))
        x, z = chain.line.interpolate(s).coords[0]
        if h < 3.5 or no_piers.intersects(Point(x, z)) or under.intersects(Point(x, z)):
            continue
        pier = Point(x, z).buffer(0.9, quad_segs=2)
        tris, _ = walls(pier, 0, h - DECK_DEPTH)
        tiles.scatter("barrier", tris)
        piers.append({"x": x, "z": z})
    return piers


def add_cable_bridge(tiles: Tiles, spec: dict, chains: dict, water_y: float) -> list[dict]:
    chain = chains[spec["chain"]]
    # Pylons and cables stand on the midline, which is this chain's right edge.
    mid = lambda s: np.array([np.interp(s, chain.s, chain.right[:, k]) for k in (0, 1)])
    deck = lambda s: float(np.interp(s, chain.s, chain.heights))
    top = water_y + spec["pylonHeightAboveWater"]
    pylons, steel, cables = [], [], []
    for sign in (-1, 1):
        s = spec["centreChainage"] + sign * spec["mainSpan"] / 2
        x, z = mid(s)
        ahead = mid(s + 1) - mid(s)
        ahead /= np.linalg.norm(ahead)
        # Two blades lean together along the road and meet near the top.
        for lean in (-1, 1):
            foot = np.array([x + ahead[0] * 3.2 * lean, 0.0, z + ahead[1] * 3.2 * lean])
            steel.append(prism(foot, np.array([x, top, z]), 1.3, 0.55, 4))
        for i in range(spec["cablesPerSide"]):
            reach = 14 + i * (spec["mainSpan"] / 2 - 22) / (spec["cablesPerSide"] - 1)
            anchor = top - 16 + i * 14 / (spec["cablesPerSide"] - 1)
            for way in (-1, 1):
                px, pz = mid(s + way * reach)
                cables.append(prism(np.array([x, anchor, z]), np.array([px, deck(s + way * reach) + 0.9, pz]), 0.11, 0.11, 4))
        pylons.append({"x": float(x), "z": float(z), "topY": top, "deckY": deck(s)})
    double = lambda parts: np.concatenate([np.concatenate([p, p[:, [0, 2, 1]]]) for p in parts])
    tiles.scatter("barrier", double(steel))
    tiles.scatter("cable", double(cables))
    return pylons


def add_metro(tiles: Tiles, spec: dict, nodes: dict, ways: dict, halls: list, region, no_piers) -> dict:
    """Elevated railway from mapped tracks. Heights, piers and station shapes are estimates."""
    tracks = [LineString([nodes[n] for n in w["nodes"] if n in nodes]).intersection(region)
              for _, w in sorted(ways.items()) if w.get("tags", {}).get("railway") == "subway"]
    tracks = [t for t in tracks if not t.is_empty]
    if not tracks:
        return {"piers": [], "lines": [], "stations": [], "halls": [], "gaps": 0}
    top, low = spec["railY"], spec["railY"] - 1.8
    double = lambda t: np.concatenate([t, t[:, [0, 2, 1]]])
    # Filling between the tracks makes one deck.
    deck = set_precision(unary_union([t.buffer(2.4, cap_style="flat") for t in tracks]).buffer(1.6).buffer(-1.6).intersection(region), 0.001)
    for key in tiles.keys:
        part = deck.intersection(tiles.square(key))
        tiles.add(key, "concrete", np.concatenate([double(fill(part, top)), double(fill(part, low))]))
    for p in polygons(deck):
        side, _ = walls(p, low, top + BARRIER)
        tiles.scatter("concrete", double(side))

    # Piers stand under the middle of the deck wherever there is room between the carriageways.
    blocked, piers, last, empty = prep(no_piers), [], [], []
    for t in sorted(tracks, key=lambda t: -t.length):
        for part in getattr(t, "geoms", [t]):
            for s in np.arange(14, part.length, 28.0):
                if any(part.interpolate(s).distance(q) < 22 for q in last + empty):
                    continue
                for shift in (0, 4, -4, 8, -8, 12, -12):
                    p = part.interpolate(min(max(s + shift, 0), part.length))
                    middle = deck.intersection(p.buffer(7)).centroid
                    q = part.interpolate(min(s + shift + 0.5, part.length)) if s + shift + 0.5 < part.length else part.interpolate(s + shift - 0.5)
                    l = max(1e-6, q.distance(p))
                    across = (-(q.y - p.y) / l, (q.x - p.x) / l)
                    # The divider is often a little to one side of the deck's middle.
                    tries = [Point(middle.x + across[0] * k, middle.y + across[1] * k) for k in (0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6, 2, -2, 2.4, -2.4)]
                    around = next((t for t in tries if not blocked.intersects(t)), None)
                    if around is not None:
                        last.append(around)
                        piers.append({"x": around.x, "z": around.y})
                        tris, _ = walls(around.buffer(1.0, quad_segs=2), 0, low)
                        tiles.scatter("barrier", tris)
                        break
                else:
                    empty.append(part.interpolate(s))
    stations = []
    shells = []
    for name, x, z, te in halls:
        near = min(tracks, key=lambda t: t.distance(Point(x, z)))
        if not region.contains(Point(x, z)) or near.distance(Point(x, z)) > 40:
            continue
        s = near.project(Point(x, z))
        ends = [near.interpolate(max(0, min(near.length, s + d))) for d in (-65, 65)]
        hall = LineString(ends).buffer(10, cap_style="flat").intersection(region)
        base, roof, key = top - 5.5, top + 6.5, tiles.key(x, z)
        side, uv = walls(hall, base, roof)
        caps = np.concatenate([fill(hall, roof), fill(hall, base)[:, [0, 2, 1]]])
        tiles.add(key, "building", side, uv, (206, 214, 216))
        tiles.add(key, "building", caps, np.zeros((len(caps), 3, 2)), (168, 180, 184))
        shells.append({"name": name, "te": te, "x": x, "z": z, "hall": hall})
        stations.append({"name": name, "x": round(x, 1), "z": round(z, 1)})
    lines = [[[round(a, 1), round(b, 1)] for a, b in g.coords] for t in tracks for g in getattr(t, "geoms", [t]) if g.length > 60]
    return {"piers": piers, "lines": lines, "stations": stations, "halls": shells, "gaps": len(empty)}


def painted_lanes(e) -> int:
    """The recorded lane count, unless the road was narrowed and could not hold that many."""
    recorded = lane_count(e.tags, e.oneway) or max(2, round(e.width / 3.4))
    return max(1, min(recorded, int(e.width / 2.7)))


def add_ground_markings(tiles: Tiles, edges, elevated: set[int], pits) -> None:
    dashes, open_pit = [], prep(pits)
    for e in edges:
        if e.way in elevated or e.tags["highway"] not in MAJOR or e.width < 6:
            continue
        lanes = painted_lanes(e)
        line = LineString(e.points)
        for lane in range(1, lanes):
            off = -e.width / 2 + e.width * lane / lanes
            for s in np.arange(8, line.length - 11, 9.0):
                p, q = (np.array(line.interpolate(v).coords[0]) for v in (s, s + 3))
                if open_pit.intersects(LineString([p, q]).buffer(abs(off) + 0.1)):
                    continue
                d = (q - p) / max(1e-6, np.linalg.norm(q - p))
                r = np.array([-d[1], d[0]])
                corners = [p + r * (off - 0.07), p + r * (off + 0.07), q + r * (off + 0.07), q + r * (off - 0.07)]
                dashes.append(quads(*[np.array([[c[0], 0.03, c[1]]]) for c in corners]))
    if dashes:
        tiles.scatter("marking", face_up(np.concatenate(dashes)))


def route_line(path, edges) -> list[list[float]]:
    """Drivable line: carriageway centre on one-way roads, left half on two-way roads."""
    pts: list[tuple[float, float, float]] = []
    for i, forward in path:
        e = edges[i]
        xy, h = np.array(e.points), np.array(e.heights)
        if not forward:
            xy, h = xy[::-1], h[::-1]
        if not e.oneway:
            d = np.gradient(xy, axis=0)
            d /= np.maximum(1e-6, np.linalg.norm(d, axis=1))[:, None]
            xy = xy + np.column_stack([d[:, 1], -d[:, 0]]) * e.width / 4
        for p, y in zip(xy, h):
            if not pts or math.dist(pts[-1][:2], p) > 0.3:
                pts.append((p[0], p[1], y))
    a = np.array(pts)
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(a[:, :2], axis=0), axis=1))])
    t = np.arange(0, s[-1], 3.0)
    out = np.column_stack([np.interp(t, s, a[:, k]) for k in range(3)])
    for _ in range(2):  # Round the corners a car cannot take sharply.
        out[1:-1, :2] = (out[:-2, :2] + out[1:-1, :2] * 2 + out[2:, :2]) / 4
    return [[round(float(x), 3), round(float(y), 3), round(float(z), 3)] for x, z, y in out]


def added_buildings(merged: dict, proj: Projection, region, mapped: list) -> tuple[list, int]:
    """Buildings that OpenStreetMap lacks, cut back where they touch a mapped one."""
    tree, out, skipped = STRtree(mapped), [], 0
    inside = prep(region)
    for e in merged["extra"]:
        shape = Polygon([proj.local(*p) for p in e["ring"]])
        shape = shape if shape.is_valid else shape.buffer(0)
        if shape.area < 9 or not inside.contains(shape.representative_point()):
            continue
        near = [mapped[int(j)] for j in tree.query(shape) if mapped[int(j)].intersects(shape)]
        if near:
            left = max(polygons(shape.difference(unary_union(near).buffer(0.25, join_style="mitre"))), key=lambda p: p.area, default=None)
            if left is None or left.area < max(9, shape.area * 0.5):
                skipped += 1
                continue
            shape = left
        out.append((e["id"], {"building": "yes"}, shape))
    return out, skipped


def travel(edges, router: Router, a, b):
    """Shortest legal drive between the named roads nearest two places."""
    named = [(i, LineString(e.points)) for i, e in enumerate(edges) if e.drivable and e.tags["highway"] in MAJOR | {"residential", "unclassified"}]
    tree = STRtree([l for _, l in named])
    near = lambda p: [edges[named[int(k)][0]].way for k in sorted(tree.query(Point(*p).buffer(140)), key=lambda k: named[int(k)][1].distance(Point(*p)))]
    best, starts, ends = None, list(dict.fromkeys(near(a)))[:4], list(dict.fromkeys(near(b)))[:4]
    for s in starts:
        for t in ends:
            path = router.route(s, t) if s != t else None
            length = sum(edges[i].length for i, _ in path) if path else 0
            if path and (best is None or length < best[0]):
                best = (length, path)
    return best[1] if best else None


def compile_map(elements: list[dict], config: dict, fixes: dict, merged: dict | None = None):
    grid = 0.001
    proj = Projection(config["projection"], config["origin"]["lon"], config["origin"]["lat"])
    tiles = Tiles(config)
    region = tiles.bounds()
    nodes, ways, relations, areas, bad = assemble(elements, proj)
    for way, fix in fixes.get("tagFixes", {}).items():
        ways[int(way)] = {**ways[int(way)], "tags": {**ways[int(way)]["tags"], **fix["tags"]}}
    edges, cuts = build_graph(ways, nodes, region)
    rails = [LineString([nodes[n] for n in w["nodes"] if n in nodes]) for _, w in sorted(ways.items()) if w.get("tags", {}).get("railway") == "subway"]
    fitted = fit_widths(edges, {int(w) for c in fixes["chains"] for w in c["ways"]}, rails)
    chains = build_chains(fixes["chains"], ways, nodes, region)
    elevated = {w: c for c in chains.values() for w in c.ways}
    for e in edges:
        c = elevated.get(e.way)
        if c:  # Densify so graph heights follow the ramp.
            line = LineString(e.points)
            s = np.unique(np.concatenate([[line.project(Point(p)) for p in e.points], np.arange(0, line.length, 6.0)]))
            e.points = [line.interpolate(v).coords[0] for v in s]
            e.heights = [c.height_at(*p) for p in e.points]
        else:
            e.heights = [0.0] * len(e.points)

    # Use mapped footprints before trimming. Satellite alignment is too uncertain for this.
    fit_local_streets(edges, [g for _, t, g in areas if t.get("building", "no") not in
                               {"no", "roof", "train_station", "bridge"} and g.area >= 20], elevated)
    ground_roads = unary_union([
        LineString(e.points).buffer(e.width / 2, cap_style="round", join_style="round", quad_segs=4)
        for e in edges if e.way not in elevated
    ])
    low_decks = unary_union([c.strips(lambda i: max(c.heights[i], c.heights[i + 1]) < 2.2 and not c.is_covered(i)) for c in chains.values()])
    # Open cuts, where the ground is missing above an underpass.
    pits = unary_union([c.strips(lambda i: min(c.heights[i], c.heights[i + 1]) < -0.02 and not c.is_covered(i)) for c in chains.values()])
    pits = set_precision(pits.intersection(region), grid) if not pits.is_empty else pits
    decks = unary_union([c.footprint for c in chains.values()])
    ground_roads = set_precision(ground_roads.intersection(region), grid)

    lake = unary_union([g for _, t, g in areas if t.get("natural") == "water"]).intersection(region)
    lake = set_precision(lake.difference(ground_roads.buffer(0.5, quad_segs=2)).buffer(0), grid)
    parks = unary_union([g for _, t, g in areas if t.get("leisure") in ("park", "garden", "pitch") and "natural" not in t])
    paved = set_precision(ground_roads.difference(low_decks), grid)
    green = set_precision(parks.intersection(region).difference(unary_union([ground_roads, lake, low_decks])), grid)
    soil = set_precision(region.difference(unary_union([ground_roads, lake, green, low_decks])), grid)
    solid = region.difference(unary_union([lake, pits]))
    for key in tiles.keys:
        square = tiles.square(key)
        for layer, area, y in (("ground", soil, 0), ("park", green, 0), ("road", paved, 0), ("water", lake, fixes["waterY"]), ("floor", solid, 0)):
            tiles.add(key, layer, fill(area.intersection(square), y))
    for p in polygons(lake):
        shore, _ = walls(p, fixes["waterY"], 0)
        tiles.scatter("bank", shore[:, [0, 2, 1]])

    no_piers = prep(unary_union([ground_roads.buffer(1.3, quad_segs=2), lake.buffer(2)]))
    piers = [p for c in chains.values() for p in add_chain(tiles, c, list(chains.values()), no_piers)]
    pylons = add_cable_bridge(tiles, fixes["cableBridge"], chains, fixes["waterY"]) if "cableBridge" in fixes else []
    halls = [(e["tags"].get("name"), *nodes[e["id"]], e["tags"].get("name:te") or "") for e in elements if e["type"] == "node" and e.get("tags", {}).get("railway") == "station"]
    halls = sorted(set(halls))
    clear = unary_union([ground_roads.buffer(1.05, quad_segs=2), lake.buffer(2), decks.buffer(1.4)])
    metro = add_metro(tiles, fixes["metro"], nodes, ways, halls, region, clear) if "metro" in fixes else None
    if metro:
        piers += metro["piers"]
    add_ground_markings(tiles, edges, set(elevated), pits)

    keep_clear = unary_union([LineString(e.points).buffer(e.width / 2 + 0.4, quad_segs=4) for e in edges if e.way not in elevated])
    no_build = unary_union([keep_clear, decks.buffer(0.8), lake])
    blocked, nearby = prep(no_build), {}
    heights, records, trimmed, dropped, footprints = Counter(), [], [], [], []
    known, skipped = {}, 0
    if merged:
        mapped = [g for _, t, g in areas if t.get("building", "no") != "no"]
        extra, skipped = added_buildings(merged, proj, region, mapped)
        known = {**merged["osm"], **{e["id"]: e["h"] for e in merged["extra"]}}
    else:
        extra = []
    stations = []
    for source, tags, shape in [*areas, *extra]:
        if tags.get("building") == "train_station" and metro:
            stations.append((source, tags, shape))  # Raised above the street, so it is not a block on the ground.
            continue
        if tags.get("building", "no") == "no" or not region.contains(shape.representative_point()):
            continue
        original = shape.area
        if blocked.intersects(shape):
            # Cutting against the surroundings only is much faster than against the whole city.
            c = shape.representative_point()
            key = tiles.key(c.x, c.y)
            if key not in nearby:
                nearby[key] = no_build.intersection(tiles.square(key).buffer(120, join_style="mitre"))
            local = nearby[key] if tiles.square(key).buffer(119, join_style="mitre").contains(shape) else no_build
            shape = shape.difference(local).buffer(0)
            pieces = [p for p in polygons(shape) if p.area > 12]
            if sum(p.area for p in pieces) < original * 0.35:
                dropped.append(source)
                continue
            shape = unary_union(pieces)
            if shape.area < original * 0.98:
                trimmed.append(source)
        height, kind = known.get(source) or building_height(source, tags, original)
        height = max(3.0, height)
        heights[kind] += 1
        seeded = random.Random(source + "colour")
        color = seeded.choice(PALETTE)
        c = shape.representative_point()
        key = tiles.key(c.x, c.y)
        side, uv = walls(shape, 0, height)
        # Align the texture to whole storeys. Negative U selects the office glazing
        # shader without a new draw call or a change to the tile binary format.
        office = tags.get("building") == "office" or tags.get("office", "no") != "no"
        levels = str(tags.get("building:levels", ""))
        count = int(levels) if levels.isdecimal() and len(levels) <= 3 else 0
        if not 2.2 <= height / max(count, 1) <= 6 or not count:
            count = max(1, round(height / (3.9 if office else 3.2)))
        uv[..., 1] *= 3.3 * count / height
        uv[..., 0] += 3.6 * seeded.randrange(4)
        if office:
            uv[..., 0] = -uv[..., 0] - 14.4
        roof = fill(shape, height)
        tiles.add(key, "building", side, uv, color)
        tiles.add(key, "building", roof, np.zeros((len(roof), 3, 2)), tuple(int(v * 0.86) for v in color))
        records.append({"source": source, "height": round(height, 2), "from": kind})
        footprints.append((source, tags, shape, height, original))

    restrictions = turn_bans(edges, relations)
    router = Router(edges, restrictions)
    routes, paths = {}, {}
    for name, via in fixes.get("routes", {}).items():
        paths[name] = router.through(via)
        if paths[name] and len(paths[name]) > 1 and paths[name][0] == paths[name][-1]:
            paths[name].pop()  # A closed loop, so do not repeat the first road.
        routes[name] = route_line(paths[name], edges) if paths[name] else None

    journeys = {}
    for j in fixes.get("journeys", []):
        ends = [proj.local(e[2], e[1]) for e in (j["from"], j["to"])]
        path = travel(edges, router, *ends) if all(region.contains(Point(*p)) for p in ends) else None
        journeys[j["id"]] = path
        if path:
            routes["drive-" + j["id"]] = route_line(path, edges)

    context = dict(
        journeys=journeys,
        proj=proj, tiles=tiles, region=region, nodes=nodes, ways=ways, areas=areas, edges=edges, cuts=cuts, chains=chains,
        elevated=elevated, ground_roads=ground_roads, lake=lake, routes=routes, paths=paths, router=router, piers=piers, pylons=pylons,
        restrictions=restrictions, records=records, fixes=fixes, config=config, no_build=no_build, pits=pits, metro=metro, footprints=footprints, stations=stations, points=(merged or {}).get("points", {}), soil=soil, green=green, decks=decks, low_decks=low_decks,
        report={
            "buildings": {"total": len(records), "heightFrom": dict(heights), "addedBeyondOpenStreetMap": len(extra), "addedButOverlapping": skipped, "trimmedAwayFromRoads": trimmed, "dropped": dropped},
            "roads": {
                "edges": len(edges), "widthFrom": dict(Counter(e.width_source for e in edges)),
                "fitted": fitted, "missingLanes": len({e.way for e in edges if "lanes" not in e.tags}),
                "turnRestrictions": len(restrictions), "turnRestrictionsNotEnforced": unsupported_bans(relations),
                "restrictedAccess": len({e.way for e in edges if not e.drivable}),
            },
            "metro": {"piers": len(metro["piers"]), "spansWithoutPier": metro["gaps"], "stations": len(metro["stations"])} if metro else None,
            "invalidGeometryRepaired": bad,
        },
    )
    return context


def write(context: dict, out: Path, checks: dict) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*"):
        if old.suffix in (".bin", ".json"):
            old.unlink()
    tiles, config, size = context["tiles"], context["config"], context["config"]["tileSize"]
    digest, entries, triangles = hashlib.sha256(), [], 0
    for key in tiles.keys:
        payload, table = bytearray(), {}
        for layer, parts in sorted(tiles.layers[key].items()):
            # Snap globally before localising, so shared vertices stay identical in both tiles.
            pos = np.round(np.concatenate([p for p, _, _ in parts]), 3)
            pos = (pos - [key[0] * size, 0, key[1] * size]).astype("<f4").reshape(-1, 3)
            entry = {"offset": len(payload), "vertices": len(pos)}
            payload += pos.tobytes()
            if parts[0][1] is not None:
                payload += np.concatenate([u for _, u, _ in parts]).astype("<f4").tobytes()
                payload += np.concatenate([np.tile(np.array([*c, 255], "u1"), (len(p) * 3, 1)) for p, _, c in parts]).tobytes()
                entry["surface"] = True
            table[layer] = entry
            triangles += len(pos) // 3
        name = f"{key[0]}_{key[1]}.bin"
        (out / name).write_bytes(payload)
        digest.update(name.encode() + payload)
        entries.append({"x": key[0], "z": key[1], "file": name, "bytes": len(payload), "layers": table})
    r = lambda v: round(float(v), 3)
    graph = json.dumps({
        "edges": [{
            "way": e.way, "a": str(e.a), "b": str(e.b), "name": e.tags.get("name") or e.tags.get("ref"), "class": e.tags["highway"],
            "width": round(e.width, 2), "widthSource": e.width_source, "oneway": e.oneway, "drivable": e.drivable,
            "points": [[r(p[0]), r(h), r(p[1])] for p, h in zip(e.points, e.heights)],
        } for e in context["edges"]],
        "restrictions": [{"from": a, "via": str(b), "to": c} for a, b, c in context["restrictions"]],
        "water": [[[r(x), r(z)] for x, z in p.exterior.simplify(0.5).coords] for p in polygons(context["lake"])],
        "places": context["fixes"].get("places", []),
        "cuts": [{
            "way": c["way"], "x": r(c["x"]), "z": r(c["z"]), "in": [r(v) for v in c["in"]],
            **({"y": r(context["elevated"][c["way"]].height_at(c["x"], c["z"]))} if c["way"] in context["elevated"] else {}),
        } for c in context["cuts"]],
        **({"rail": context["metro"]["lines"], "stations": context["metro"]["stations"]} if context["metro"] else {}),
    }, separators=(",", ":"), ensure_ascii=False).encode()
    (out / "graph.json").write_bytes(graph)
    digest.update(graph)
    loop = context["routes"].get("loop")
    meeting = context["fixes"].get("meetingPoint")
    spawn = None
    if loop:
        (ax, ay, az), (bx, _, bz) = loop[4], loop[6]
        spawn = {"x": ax, "y": ay, "z": az, "heading": round(math.atan2(bx - ax, -(bz - az)), 5)}
    manifest = {
        "format": FORMAT, "id": config["id"], "tileSize": size, "origin": config["origin"], "projection": config["projection"],
        "axes": "X east, Y up, Z south, metres", "waterY": context["fixes"]["waterY"],
        "source": {k: config[k] for k in ("source", "url", "license", "attribution", "licenseUrl", "snapshot", "bbox", "sha256")},
        "knownGaps": config["knownGaps"], "report": context["report"], "checks": checks,
        "spawn": spawn, "meetingPoint": meeting, "pylons": context["pylons"], "routes": context["routes"], "tiles": entries,
        "triangles": triangles,
    }
    digest.update(json.dumps({k: manifest[k] for k in ("spawn", "routes", "origin", "tileSize", "format")}, sort_keys=True).encode())
    manifest["mapHash"] = digest.hexdigest()
    (out / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":"), ensure_ascii=False), "utf8")
    (out / "provenance.json").write_text(json.dumps({"buildings": context["records"]}, separators=(",", ":")), "utf8")
    return manifest
