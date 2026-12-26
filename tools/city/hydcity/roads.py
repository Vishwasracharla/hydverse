"""Road graph, widths, routing and hand-authored elevated chains."""
from __future__ import annotations

import heapq
import math
from collections import defaultdict
from dataclasses import dataclass, field
from functools import cached_property

import numpy as np
from shapely import unary_union
from shapely.geometry import LineString, Point, Polygon, box
from shapely.prepared import prep
from shapely.strtree import STRtree

LANE = 3.3
# Used only when a way has neither a width nor a lane count: (one-way, two-way) metres.
CLASS_WIDTH = {
    "motorway": (10.5, 14.0), "motorway_link": (5.5, 7.0),
    "primary": (9.9, 13.2), "secondary": (7.0, 10.0), "tertiary": (6.6, 8.5),
    "primary_link": (5.5, 7.0), "secondary_link": (5.5, 7.0), "tertiary_link": (5.0, 6.6),
    "residential": (5.0, 6.0), "living_street": (4.5, 5.0), "unclassified": (5.0, 6.0), "service": (3.8, 4.5),
}
TWO_LANES = 2 * LANE + 0.6
MAJOR = {"motorway", "motorway_link", "primary", "secondary", "tertiary", "primary_link", "secondary_link", "tertiary_link"}


@dataclass
class Edge:
    way: int
    a: object
    b: object
    points: list[tuple[float, float]]
    tags: dict
    width: float
    width_source: str
    oneway: bool
    drivable: bool
    length: float = 0.0
    heights: list[float] = field(default_factory=list)


def lane_count(tags: dict, oneway: bool) -> int | None:
    def count(key):
        s = str(tags.get(key, "")).strip()
        return int(s) if s.isdecimal() and len(s) <= 2 and 0 < int(s) <= 16 else None

    if n := count("lanes"):
        return n
    if oneway:
        return count("lanes:backward" if direction(tags) < 0 else "lanes:forward")
    a, b = count("lanes:forward"), count("lanes:backward")
    if a and b:
        return a + b + (count("lanes:both_ways") or 0)
    return None


def road_width(tags: dict, oneway: bool) -> tuple[float, str]:
    for key in ("width:carriageway", "width"):
        raw = str(tags.get(key, "")).strip().lower()
        try:
            width = float(raw.removesuffix("m"))
            if math.isfinite(width) and 0 < width <= 60:
                return max(2.5, width), "width"
        except ValueError:
            pass
    if lanes := lane_count(tags, oneway):
        return max(4.5, lanes * LANE + 0.6), "lanes"
    return CLASS_WIDTH[tags["highway"]][0 if oneway else 1], "class"


def fit_local_streets(edges, buildings, elevated):
    """Only reduce class estimates where several cross sections meet nearby walls."""
    if not buildings:
        return
    tree = STRtree(buildings)
    for e in edges:
        if (e.width_source != "class" or e.way in elevated or e.length < 12
                or e.tags["highway"] not in {"residential", "living_street", "service", "unclassified"}
                or e.tags.get("bridge") or e.tags.get("tunnel")):
            continue
        line = LineString(e.points)
        radius = e.width / 2 + 0.4
        idx = tree.query(line, predicate="dwithin", distance=radius)
        if not len(idx):
            continue
        # A footprint across the centre line is an alignment conflict, not evidence of width.
        nearby = [buildings[i] for i in idx if line.distance(buildings[i]) > 1.5]
        if not nearby:
            continue
        gaps = [min(line.interpolate(f, normalized=True).distance(b) for b in nearby)
                for f in (0.15, 0.325, 0.5, 0.675, 0.85)]
        limit = max(3.2 if e.tags["highway"] == "service" else 3.8,
                    e.width * 0.75, 2 * (sorted(gaps)[2] - 0.45))
        if limit < e.width - 0.1:
            e.width, e.width_source = round(limit, 2), "frontage-estimate"


def turn_bans(edges, relations):
    """Expand unconditional single-via-node only_* turns into graph-compatible bans."""
    exits = defaultdict(set)
    for e in edges:
        if e.drivable:
            exits[e.a].add(e.way)
            if not e.oneway:
                exits[e.b].add(e.way)
    bans = set()
    for rel in relations:
        t = rel.get("tags", {})
        if t.get("type") != "restriction" or set(t.get("except", "").split(";")) & {"motorcar", "motor_vehicle", "vehicle"}:
            continue
        rule = t.get("restriction:motorcar", t.get("restriction:motor_vehicle", t.get("restriction", "")))
        parts = rel["members"]
        m = {x["role"]: x["ref"] for x in parts if x["type"] == ("node" if x["role"] == "via" else "way")}
        if len(parts) != 3 or set(m) != {"from", "via", "to"}:
            continue
        a, v, b = m["from"], m["via"], m["to"]
        if rule.startswith("no_"):
            bans.add((a, v, b))
        elif rule.startswith("only_") and b in exits[v]:
            bans.update((a, v, other) for other in exits[v] if other != b)
    return sorted(bans)


def road_bans(edges, relations) -> tuple[list[tuple[tuple[int, ...], bool]], list[int]]:
    """Restrictions that pass along connecting roads: ((from, via, ..., to), only) and the ids that cannot be used."""
    known = {e.way for e in edges if e.drivable}
    bans, unusable = [], []
    for r in relations:
        t = r.get("tags", {})
        via = [m["ref"] for m in r.get("members", []) if m["role"] == "via" and m["type"] == "way"]
        if t.get("type") != "restriction" or not via or set(t.get("except", "").split(";")) & {"motorcar", "motor_vehicle", "vehicle"}:
            continue
        rule = t.get("restriction:motorcar", t.get("restriction:motor_vehicle", t.get("restriction", "")))
        ends = {k: [m["ref"] for m in r["members"] if m["role"] == k and m["type"] == "way"] for k in ("from", "to")}
        chain = (*ends["from"], *via, *ends["to"])
        if len(ends["from"]) != 1 or len(ends["to"]) != 1 or not rule.startswith(("no_", "only_")) or not set(chain) <= known:
            unusable.append(r["id"])
        else:
            bans.append((chain, rule.startswith("only_")))
    return sorted(bans), sorted(unusable)


def direction(tags: dict) -> int:
    """1 forward only, -1 backward only, 0 both ways."""
    value = tags.get("oneway")
    if value in ("-1", "reverse"):
        return -1
    if value in ("yes", "1", "true") or (value is None and tags.get("junction") in ("roundabout", "circular")):
        return 1
    return 0


def build_graph(ways: dict, nodes: dict, bounds: Polygon) -> tuple[list[Edge], list[dict]]:
    """Edges split at shared nodes. Roads that only cross on the plan stay disconnected."""
    roads = {i: w for i, w in ways.items() if w.get("tags", {}).get("highway") in CLASS_WIDTH and w["tags"].get("area") != "yes"}
    uses: dict[int, int] = defaultdict(int)
    for w in roads.values():
        for k, n in enumerate(w["nodes"]):
            uses[n] += 2 if k in (0, len(w["nodes"]) - 1) else 1
    area = prep(bounds)
    known: dict = {}

    def inside(p) -> bool:
        if p not in known:
            known[p] = area.intersects(Point(p))
        return known[p]

    def cut(way, at, towards) -> None:
        """Where a road leaves the map, with the direction back inside."""
        d = math.dist(at, towards) or 1.0
        cuts.append({"way": way, "x": at[0], "z": at[1], "in": [(towards[0] - at[0]) / d, (towards[1] - at[1]) / d]})

    edges, cuts = [], []
    for way, w in sorted(roads.items()):
        tags = w["tags"]
        sense = direction(tags)
        refs = [n for n in w["nodes"] if n in nodes]
        if sense < 0:
            refs.reverse()
        width, source = road_width(tags, sense != 0)
        access = tags.get("motorcar", tags.get("motor_vehicle", tags.get("vehicle", tags.get("access"))))
        drivable = access not in ("no", "private")

        def emit(ids, pts):
            if len(pts) > 1:
                length = LineString(pts).length
                if length > 0.01:
                    edges.append(Edge(way, ids[0], ids[1], pts, tags, width, source, sense != 0, drivable, length))

        start, points = None, []
        for k, (n, m) in enumerate(zip(refs, refs[1:])):
            p, q = nodes[n], nodes[m]
            if not inside(p) and not inside(q) and not area.intersects(LineString([p, q])):
                continue
            if inside(p) and inside(q):
                clipped = [p, q]
            else:
                part = LineString([p, q]).intersection(bounds)
                if part.geom_type == "MultiLineString":
                    # The segment clips an inner corner of the map. Keep the piece joined to the road.
                    here = Point(p) if inside(p) else Point(q)
                    part = min(part.geoms, key=lambda g: (g.distance(here), -g.length))
                if part.geom_type != "LineString" or part.is_empty:
                    continue
                clipped = list(part.coords)
                if math.dist(clipped[0], p) > math.dist(clipped[-1], p):
                    clipped.reverse()
            if not points:
                start = n if inside(p) else f"cut:{way}:{k}:in"
                points = [clipped[0]]
                if not inside(p):
                    cut(way, clipped[0], clipped[-1])
            points.append(clipped[-1])
            if not inside(q):
                cut(way, clipped[-1], clipped[0])
                emit((start, f"cut:{way}:{k}:out"), points)
                points = []
            elif uses[m] > 1:
                emit((start, m), points)
                start, points = m, [q]
        # The final node always has uses >= 2, so nothing is left over.
    return edges, cuts


def fit_widths(edges: list[Edge], fixed: set[int], rails: list[LineString]) -> dict:
    """Narrows dual carriageways that would overlap.

    The source maps each carriageway's centre line, so the measured gap between the two limits how wide they can be.
    Also counts on which side the opposite carriageway lies, which shows whether the source agrees with driving on the left.
    """
    use = [e for e in edges if e.oneway and e.tags["highway"] in MAJOR and e.width_source != "width"]
    lines = [LineString(e.points) for e in use]
    tree, gaps, sides = STRtree(lines), defaultdict(list), {"right": 0, "left": 0}
    track = unary_union(rails) if rails else None
    for i, (e, line) in enumerate(zip(use, lines)):
        for s in np.arange(4, line.length, 9.0):
            p, q = (np.array(line.interpolate(v).coords[0]) for v in (s, min(line.length, s + 0.5)))
            d = (q - p) / max(1e-6, np.linalg.norm(q - p))
            right = np.array([-d[1], d[0]])
            best = None
            for side, name in ((right, "right"), (-right, "left")):
                ray = LineString([p, p + side * 26])
                for j in tree.query(ray):
                    j = int(j)
                    if j == i or not lines[j].intersects(ray):
                        continue
                    hit = ray.intersection(lines[j]).representative_point()
                    t = lines[j].project(hit)
                    a, b = (np.array(lines[j].interpolate(v).coords[0]) for v in (max(0, t - 0.5), t + 0.5))
                    f = (b - a) / max(1e-6, np.linalg.norm(b - a))
                    gap = math.dist(p, hit.coords[0])
                    if f @ d < -0.94 and gap > 5 and (best is None or gap < best[0]):
                        best = (gap, name)
            if best:
                sides[best[1]] += 1
                if best[1] == "right":
                    under = track is not None and track.distance(Point(*p)) < 13
                    gaps[e.way].append(best[0] - (2.4 if under else 1.6))
    narrowed = {}
    for e in use:
        room = gaps.get(e.way)
        if e.way in fixed or not room or len(room) < 2:
            continue
        limit = max(TWO_LANES, float(np.percentile(room, 40)))
        if limit < e.width - 0.2:
            narrowed[e.way] = [round(e.width, 1), round(limit, 1)]
            e.width, e.width_source = limit, "separation"
    return {"narrowed": narrowed, "oppositeCarriagewaySide": sides}


class Router:
    """Shortest path over directed edges, honouring one-way roads and turn restrictions."""

    def __init__(self, edges: list[Edge], restrictions: list[tuple[int, int, int]], along: list[tuple[tuple[int, ...], bool]] = ()):
        self.along = list(along)
        self.edges = edges
        self.banned = set(restrictions)
        self.out = defaultdict(list)
        for i, e in enumerate(edges):
            if e.drivable:
                self.out[e.a].append((i, True))
                if not e.oneway:
                    self.out[e.b].append((i, False))

    def _follow(self, held: tuple, way: int, to: int) -> tuple | None:
        """How far each banned chain of roads has been driven after moving on to the next road. None if the move completes one."""
        now = []
        for ban, k in {*held, *((n, 0) for n, (chain, _) in enumerate(self.along) if chain[0] == way)}:
            chain, only = self.along[ban]
            if to == way:
                now.append((ban, k))
            elif to == chain[k + 1]:
                if k + 2 < len(chain):
                    now.append((ban, k + 1))
                elif not only:
                    return None
            elif only and k + 2 == len(chain):
                return None
        return tuple(sorted(now))

    def _held(self, path: list[tuple[int, bool]]) -> tuple:
        held: tuple = ()
        for a, b in zip(path, path[1:]):
            held = self._follow(held, self.edges[a[0]].way, self.edges[b[0]].way) or ()
        return held

    def route(self, from_way: int, to_way: int, start: tuple | None = None, held: tuple = ()) -> list[tuple[int, bool]] | None:
        starts = [start] if start else [s for v in self.out.values() for s in v if self.edges[s[0]].way == from_way and s[1]]
        # Starting on the first edge of a way makes later waypoints cover the whole way.
        if not start:
            heads = {self.edges[i].b for i, _ in starts}
            starts = [s for s in starts if self.edges[s[0]].a not in heads] or starts
        queue = [(0.0, n, (*s, held), None) for n, s in enumerate(starts)]
        heapq.heapify(queue)
        seen, tick = {}, len(queue)
        while queue:
            cost, _, state, parent = heapq.heappop(queue)
            if state in seen:
                continue
            seen[state] = parent
            edge = self.edges[state[0]]
            if edge.way == to_way and (parent is not None or from_way == to_way):
                path = [state]
                while seen[path[-1]] is not None:
                    path.append(seen[path[-1]])
                return [s[:2] for s in path[::-1]]
            node = edge.b if state[1] else edge.a
            for nxt in self.out[node]:
                if nxt[0] == state[0] or (edge.way, node, self.edges[nxt[0]].way) in self.banned:
                    continue
                after = self._follow(state[2], edge.way, self.edges[nxt[0]].way)
                if after is not None and (*nxt, after) not in seen:
                    tick += 1
                    heapq.heappush(queue, (cost + self.edges[nxt[0]].length, tick, (*nxt, after), state))
        return None

    def through(self, ways: list[int]) -> list[tuple[int, bool]] | None:
        path: list[tuple[int, bool]] = []
        for a, b in zip(ways, ways[1:]):
            leg = self.route(a, b, path[-1] if path else None, self._held(path))
            if leg is None:
                return None
            path += leg if not path else leg[1:]
        return path


def smooth_profile(points: list[list[float]], s: np.ndarray) -> np.ndarray:
    """Monotone cubic through authored heights, so grades never overshoot."""
    x, y = np.array(points, float).T
    h, d = np.diff(x), np.diff(y) / np.diff(x)
    m = np.zeros(len(x))
    for i in range(1, len(x) - 1):
        if d[i - 1] * d[i] > 0:
            w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
    s = np.clip(s, x[0], x[-1])
    i = np.clip(np.searchsorted(x, s, "right") - 1, 0, len(h) - 1)
    t = (s - x[i]) / h[i]
    return (
        (2 * t**3 - 3 * t**2 + 1) * y[i] + (t**3 - 2 * t**2 + t) * h[i] * m[i]
        + (-2 * t**3 + 3 * t**2) * y[i + 1] + (t**3 - t**2) * h[i] * m[i + 1]
    )


def offsets(points: np.ndarray) -> np.ndarray:
    """Unit-width right-hand offset at each vertex, mitred so strips have no gaps."""
    d = np.diff(points, axis=0)
    d /= np.linalg.norm(d, axis=1)[:, None]
    right = np.stack([-d[:, 1], d[:, 0]], 1)
    before = np.vstack([right[:1], right])
    after = np.vstack([right, right[-1:]])
    mid = before + after
    mid /= np.linalg.norm(mid, axis=1)[:, None]
    return mid / np.maximum(0.6, (mid * after).sum(1))[:, None]


@dataclass
class Chain:
    id: str
    ways: list[int]
    line: LineString
    s: np.ndarray
    points: np.ndarray
    heights: np.ndarray
    left: np.ndarray
    right: np.ndarray
    width: float
    lanes: int
    has_median: bool
    covered: tuple[float, float] | None = None  # Chainage where the ground carries on above an underpass
    rel: np.ndarray = None  # Authored height above the surface it rises from. heights is absolute once settled.
    left_y: np.ndarray = None
    right_y: np.ndarray = None

    def __post_init__(self):
        self.rel = self.heights
        self.left_y = self.right_y = self.heights

    def settle(self, terrain) -> None:
        """Turns heights above the surface into absolute ones, for the middle and both edges."""
        at = lambda p: self.rel + terrain.rise(p[:, 0], p[:, 1], self.rel)
        self.heights, self.left_y, self.right_y = at(self.points), at(self.left), at(self.right)

    def rel_at(self, x: float, z: float) -> float:
        return float(np.interp(self.line.project(Point(x, z)), self.s, self.rel))

    @cached_property
    def footprint(self) -> Polygon:
        return Polygon(np.vstack([self.left, self.right[::-1]])).buffer(0)

    def is_covered(self, k: int) -> bool:
        """True when the segment after vertex k has ground above it."""
        return self.covered is not None and self.covered[0] <= (self.s[k] + self.s[k + 1]) / 2 <= self.covered[1]

    def strips(self, wanted) -> Polygon:
        """Plan area of the segments that pass wanted(k)."""
        return unary_union([
            Polygon([*self.left[[k, k + 1]], *self.right[[k + 1, k]]]).buffer(0) for k in range(len(self.s) - 1) if wanted(k)
        ])

    def height_at(self, x: float, z: float) -> float:
        return float(np.interp(self.line.project(Point(x, z)), self.s, self.heights))


def build_chains(specs: list[dict], ways: dict, nodes: dict, region: Polygon, step: float = 6.0) -> dict[str, Chain]:
    lines = {}
    for spec in specs:
        refs: list[int] = []
        for way in spec["ways"]:
            part = ways[way]["nodes"]
            if refs and refs[-1] != part[0]:
                raise ValueError(f"{spec['id']}: way {way} does not continue the chain")
            refs += part[1:] if refs else part
        lines[spec["id"]] = LineString([nodes[n] for n in refs])
    chains: dict[str, Chain] = {}
    by_id = {s["id"]: s for s in specs}
    for spec in specs:
        full = lines[spec["id"]]
        line = full.intersection(region)
        if line.geom_type != "LineString" or line.is_empty:
            raise ValueError(f"{spec['id']}: chain must cross the map boundary at most once")
        if full.project(Point(line.coords[0])) > full.project(Point(line.coords[-1])):
            line = line.reverse()
        # Original vertices are kept, so plan geometry matches the source exactly.
        fixed = [line.project(Point(c)) for c in line.coords[1:-1]] + spec.get("covered", [])
        s = np.unique(np.round(np.concatenate([[0, line.length], fixed, np.arange(0, line.length, step)]), 3))
        s = s[np.concatenate([[True], np.diff(s) > 0.05])]
        s[-1] = line.length
        points = np.array([line.interpolate(v).coords[0] for v in s])
        tags = ways[spec["ways"][len(spec["ways"]) // 2]]["tags"]
        width, _ = road_width(tags, True)
        lanes = int(tags.get("lanes", 2))
        unit = offsets(points)
        right_half = np.full(len(s), width / 2)
        if spec.get("median"):
            # Paired carriageways meet at the midline instead of overlapping.
            other = lines[spec["median"]]
            gap = np.array([other.distance(Point(p)) for p in points])
            right_half = np.where(gap / 2 < width / 2 + 2.5, gap / 2, width / 2)
        left_half = np.full(len(s), width / 2)
        if "narrow" in spec:
            # The outer lane peels off into a ramp here; taper over 30 m.
            n = spec["narrow"]
            inside = s - n["from"] if "from" in n else n["to"] - s
            left_half += (n["leftHalf"] - width / 2) * np.clip(inside / 30, 0, 1)
        for b in spec.get("beside", []):
            # Runs next to another deck at a different height, so each keeps to its own half of the gap.
            other = lines[b["chain"]]
            for k, p in enumerate(points):
                if b.get("from", 0) <= s[k] <= b.get("to", line.length):
                    q = other.interpolate(other.project(Point(p)))
                    toward = np.array([q.x, q.y]) - p
                    half = left_half if toward @ unit[k] < 0 else right_half
                    half[k] = min(half[k], np.linalg.norm(toward) / 2)
        left, right = points - unit * left_half[:, None], points + unit * right_half[:, None]

        if "profile" in spec:
            heights = smooth_profile(spec["profile"], s + full.project(Point(line.coords[0])))
        elif "sameHeightAs" in spec:
            ref, profile = lines[spec["sameHeightAs"]], by_id[spec["sameHeightAs"]]["profile"]
            heights = smooth_profile(profile, np.array([ref.project(Point(p)) for p in points]))
            # The paired carriageway can end a little inside its partner's profile.
            for end in (0, -1):
                if heights[end] < 0.6:
                    heights[end] = 0.0
        else:
            parent = chains[spec.get("leaves") or spec["joins"]]
            area = parent.footprint
            touching = np.array([area.distance(Point(l)) < 0.05 or area.distance(Point(r)) < 0.05 for l, r in zip(left, right)])
            follow = np.array([parent.height_at(*p) for p in points])
            order = np.arange(len(s)) if "leaves" in spec else np.arange(len(s))[::-1]
            stop = next((k for k, i in enumerate(order) if not touching[i]), len(s) - 1)
            hold = order[: stop + 1]
            fall = order[stop:]
            run = np.abs(s[fall] - s[fall[0]])
            heights = np.zeros(len(s))
            heights[hold] = follow[hold]
            top, end = follow[fall[0]], run[-1]
            ease = min(15.0, end * 0.12)
            heights[fall] = smooth_profile([[0, top], [ease, top * (1 - 0.6 * ease / end)], [end - ease, top * 0.6 * ease / end], [end, 0]], run)
        chains[spec["id"]] = Chain(spec["id"], spec["ways"], line, s, points, heights, left, right, width, lanes, "median" in spec,
                                  tuple(spec["covered"]) if "covered" in spec else None)
    return chains
