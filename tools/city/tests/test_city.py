"""A tiny invented network. No real places."""
import json

import numpy as np
import pytest

from hydcity.build import compile_map, write
from hydcity.roads import Router, road_bans
from hydcity.checks import run
from hydcity.mesh import fill, walls
from hydcity.roads import direction, road_width, smooth_profile
from hydcity.source import Projection, canonical
from shapely.geometry import Polygon, box

LON, LAT = 78.39, 17.432
PROJ = Projection("EPSG:32644", LON, LAT)


def node(i, x, z):
    lon, lat = PROJ.lonlat(x, z)
    return {"type": "node", "id": i, "lon": lon, "lat": lat}


def way(i, nodes, **tags):
    return {"type": "way", "id": i, "nodes": nodes, "tags": {k.replace("__", ":"): v for k, v in tags.items()}}


ELEMENTS = [
    # A one-way flyover (10, 11, 12) above a two-way street (20).
    node(1, -250, 0), node(2, -100, 0), node(3, 100, 0), node(4, 250, 0),
    way(10, [1, 2], highway="secondary", oneway="yes", lanes="2"),
    way(11, [2, 3], highway="secondary", oneway="yes", lanes="2", bridge="yes", layer="1"),
    way(12, [3, 4], highway="secondary", oneway="yes", lanes="2"),
    node(5, 0, -200), node(6, 0, 80), way(20, [5, 6], highway="residential"),
    # A return road, a footpath, and a road leaving the map.
    node(7, 250, 100), node(8, -250, 100), way(30, [4, 7, 8, 1], highway="tertiary", oneway="yes"),
    way(40, [2, 5], highway="footway"),
    node(9, 900, 0), way(50, [4, 9], highway="residential"),
    # A courtyard building and a lake.
    *[node(100 + i, *p) for i, p in enumerate([(-60, -60), (-20, -60), (-20, -20), (-60, -20), (-50, -50), (-30, -50), (-30, -30), (-50, -30)])],
    way(60, [100, 101, 102, 103, 100]), way(61, [104, 105, 106, 107, 104]),
    {"type": "relation", "id": 70, "tags": {"type": "multipolygon", "building": "yes", "building:levels": "4"},
     "members": [{"type": "way", "ref": 60, "role": "outer"}, {"type": "way", "ref": 61, "role": "inner"}]},
    *[node(120 + i, *p) for i, p in enumerate([(40, 30), (90, 30), (90, 80), (40, 80)])],
    way(80, [120, 121, 122, 123, 120], natural="water"),
]
CONFIG = {
    "id": "fixture", "tileSize": 256, "projection": "EPSG:32644", "origin": {"lon": LON, "lat": LAT},
    "tiles": {"minX": -2, "maxX": 1, "minZ": -2, "maxZ": 1}, "source": "test", "url": "", "license": "", "attribution": "",
    "licenseUrl": "", "snapshot": "", "bbox": {}, "sha256": "", "knownGaps": [],
}
FIXES = {
    "waterY": -4,
    "chains": [{"id": "fly", "ways": [10, 11, 12], "profile": [[0, 0], [170, 6.6], [330, 6.6], [500, 0]]}],
    "routes": {"loop": [10, 12, 30, 10]},
}


@pytest.fixture(scope="module")
def ctx():
    return compile_map(ELEMENTS, CONFIG, FIXES)


def layer(ctx, name):
    parts = [p[0] for l in ctx["tiles"].layers.values() for p in l.get(name, [])]
    return np.concatenate(parts)


def test_projection_axes_and_scale():
    x, z = PROJ.local(LON, LAT + 0.001)
    assert abs(z + 110.7) < 0.6 and abs(x) < 5  # North is negative Z.
    assert PROJ.local(LON + 0.001, LAT)[0] == pytest.approx(106.3, abs=0.5)
    assert PROJ.lonlat(*PROJ.local(78.4, 17.43)) == pytest.approx((78.4, 17.43), abs=1e-9)


def test_width_priority_and_direction():
    assert road_width({"highway": "primary", "width": "9 m", "lanes": "2"}, True) == (9.0, "width")
    assert road_width({"highway": "primary", "lanes": "3"}, True)[1] == "lanes"
    assert road_width({"highway": "service", "width": "wide"}, False)[1] == "class"
    assert [direction(t) for t in ({"oneway": "-1"}, {"oneway": "yes"}, {"junction": "roundabout"}, {})] == [-1, 1, 1, 0]


def test_graph(ctx):
    ways = {e.way for e in ctx["edges"]}
    assert 40 not in ways, "footpaths are not roads"
    over = {n for e in ctx["edges"] if e.way == 11 for n in (e.a, e.b)}
    under = {n for e in ctx["edges"] if e.way == 20 for n in (e.a, e.b)}
    assert not over & under, "a crossing on two levels is not a junction"
    assert [c["way"] for c in ctx["cuts"]] == [50]
    assert ctx["router"].route(12, 10) and ctx["router"].through([12, 11]) is not None
    assert all(f for i, f in ctx["paths"]["loop"] if ctx["edges"][i].oneway)


def test_turn_restriction_blocks_the_only_route():
    banned = [*ELEMENTS, {"type": "relation", "id": 90, "tags": {"type": "restriction", "restriction": "no_right_turn"},
              "members": [{"type": "way", "ref": 12, "role": "from"}, {"type": "node", "ref": 4, "role": "via"}, {"type": "way", "ref": 30, "role": "to"}]}]
    assert compile_map(banned, CONFIG, FIXES)["paths"]["loop"] is None


def test_turn_restriction_along_a_connecting_road():
    from types import SimpleNamespace
    edge = lambda way, a, b: SimpleNamespace(way=way, a=a, b=b, drivable=True, oneway=True, length=10.0)
    edges = [edge(1, 1, 2), edge(2, 2, 3), edge(3, 3, 4), edge(4, 3, 5), edge(5, 5, 4), edge(6, 4, 6), edge(9, 9, 2)]
    member = lambda ref, role: {"type": "way", "ref": ref, "role": role}
    ban = lambda rule, to: [{"id": 7, "tags": {"type": "restriction", "restriction": rule}, "members": [member(1, "from"), member(2, "via"), member(to, "to")]}]
    ways = lambda r, *w: [edges[i].way for i, _ in r.through(list(w))]
    assert ways(Router(edges, []), 1, 6) == [1, 2, 3, 6]
    along, unusable = road_bans(edges, ban("no_left_turn", 3))
    assert not unusable and ways(Router(edges, [], along), 1, 6) == [1, 2, 4, 5, 6]
    assert ways(Router(edges, [], along), 9, 6) == [9, 2, 3, 6], "only the banned approach is affected"
    assert ways(Router(edges, [], along), 1, 2, 6) == [1, 2, 4, 5, 6], "the ban holds across a waypoint"
    assert ways(Router(edges, [], road_bans(edges, ban("only_right_turn", 4))[0]), 1, 6) == [1, 2, 4, 5, 6]


def test_checks_pass_and_catch_a_low_deck(ctx):
    result = run(ctx)
    assert result["passed"], [r for r in result["results"] if not r["passed"]]
    low = {**FIXES, "chains": [{**FIXES["chains"][0], "profile": [[0, 0], [170, 3], [330, 3], [500, 0]]}]}
    failed = {r["name"] for r in run(compile_map(ELEMENTS, CONFIG, low))["results"] if not r["passed"]}
    assert "stacked-clearance" in failed


def test_courtyard_and_height(ctx):
    tris = layer(ctx, "building")
    assert tris[..., 1].max() == pytest.approx(4 * 3.3 + 0.6)
    roof = tris[(tris[..., 1] > 1).all(1)]
    e1, e2 = roof[:, 1] - roof[:, 0], roof[:, 2] - roof[:, 0]
    assert np.abs(np.cross(e1, e2)[:, 1]).sum() / 2 == pytest.approx(1600 - 400, rel=0.01)
    assert (np.cross(e1, e2)[:, 1] > 0).all()


def test_walls_face_outward():
    tris, _ = walls(box(0, 0, 10, 10), 0, 3)
    normals = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    outward = tris.mean(1) - [5, 1.5, 5]
    assert ((normals * outward).sum(1) > 0).all()


def test_fill_keeps_holes():
    tris = fill(Polygon(box(0, 0, 10, 10).exterior, [box(2, 2, 4, 4).exterior]), 0)
    e1, e2 = tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0]
    assert np.abs(np.cross(e1, e2)[:, 1]).sum() / 2 == pytest.approx(96)


def test_profile_never_overshoots():
    y = smooth_profile([[0, 0], [50, 6], [60, 6], [100, 0]], np.linspace(0, 100, 500))
    assert y.min() >= 0 and y.max() < 6 + 1e-9


def test_output_is_deterministic(ctx, tmp_path):
    checks = run(ctx)
    a = write(ctx, tmp_path / "a", checks)
    b = write(compile_map(ELEMENTS, CONFIG, FIXES), tmp_path / "b", checks)
    assert a["mapHash"] == b["mapHash"]
    assert json.loads((tmp_path / "a/graph.json").read_text("utf8"))["cuts"]
    for tile in a["tiles"]:
        assert (tmp_path / "a" / tile["file"]).stat().st_size == tile["bytes"]


def test_checksum_ignores_order():
    assert canonical(ELEMENTS) == canonical(ELEMENTS[::-1])


def test_underpass_opens_the_ground_only_where_uncovered():
    under = {**FIXES, "chains": [{"id": "dip", "ways": [10, 11, 12], "covered": [225, 275], "profile": [[0, 0], [200, -6.4], [300, -6.4], [500, 0]]}]}
    ctx = compile_map(ELEMENTS, CONFIG, under)
    result = run(ctx)
    assert result["passed"], [r for r in result["results"] if not r["passed"]]
    hole = ctx["pits"]
    assert not hole.intersects(box(-20, -2, 20, 2)), "the crossing street keeps its ground"
    assert hole.contains(Polygon(box(-80, -1, -70, 1).exterior))
    assert layer(ctx, "deck")[..., 1].min() == pytest.approx(-6.38, abs=0.01)
    open_cut = {**under, "chains": [{k: v for k, v in under["chains"][0].items() if k != "covered"}]}
    failed = {r["name"] for r in run(compile_map(ELEMENTS, CONFIG, open_cut))["results"] if not r["passed"]}
    assert "no-road-over-an-open-underpass" in failed


def test_metro_clears_the_flyover_and_stands_off_the_road():
    track = [node(200, 30, -240), node(201, 30, 240), way(95, [200, 201], railway="subway"),
             {"type": "node", "id": 202, "lon": PROJ.lonlat(30, 120)[0], "lat": PROJ.lonlat(30, 120)[1], "tags": {"railway": "station", "name": "Test"}}]
    high = compile_map([*ELEMENTS, *track], CONFIG, {**FIXES, "metro": {"railY": 13.4}})
    assert run(high)["passed"]
    assert [s["name"] for s in high["metro"]["stations"]] == ["Test"]
    from shapely.geometry import Point
    assert high["metro"]["piers"] and all(high["ground_roads"].distance(Point(p["x"], p["z"])) > 1 for p in high["metro"]["piers"])
    low = compile_map([*ELEMENTS, *track], CONFIG, {**FIXES, "metro": {"railY": 10}})
    assert "metro-clears-flyovers" in {r["name"] for r in run(low)["results"] if not r["passed"]}


def test_divided_road_is_narrowed_to_its_measured_gap():
    a = way(1, [1, 2], highway="primary", oneway="yes", lanes="4")
    b = way(2, [3, 4], highway="primary", oneway="yes", lanes="4")
    from hydcity.roads import build_graph, fit_widths

    # Northbound on the left (west), southbound on the right (east), 11 m apart.
    nodes = {1: (0, 100), 2: (0, -100), 3: (11, -100), 4: (11, 100)}
    edges, _ = build_graph({1: a, 2: b}, nodes, box(-300, -300, 300, 300))
    result = fit_widths(edges, set(), [])
    assert [round(e.width, 1) for e in edges] == [9.4, 9.4]
    assert result["oppositeCarriagewaySide"]["left"] == 0 < result["oppositeCarriagewaySide"]["right"]


def test_added_buildings_never_overlap_mapped_ones():
    ring = lambda x0, z0, x1, z1: [list(PROJ.lonlat(x, z)) for x, z in ((x0, z0), (x1, z0), (x1, z1), (x0, z1))]
    merged = {"osm": {"relation/70": [17.5, "satellite"]}, "points": {}, "extra": [
        {"id": "google/a", "h": [9, "satellite"], "ring": ring(-25, -60, 5, -40)},  # Partly over the courtyard building
        {"id": "google/b", "h": [6, "estimated"], "ring": ring(-59, -59, -40, -51)},  # Entirely over it
        {"id": "google/c", "h": [6, "estimated"], "ring": ring(-160, -160, -140, -140)},
    ]}
    ctx = compile_map(ELEMENTS, CONFIG, FIXES, merged)
    shapes = {source: shape for source, _, shape, *_ in ctx["footprints"]}
    assert set(shapes) == {"relation/70", "google/a", "google/c"}
    assert shapes["google/a"].intersection(shapes["relation/70"]).area == pytest.approx(0, abs=1e-6)
    assert {r["source"]: (r["height"], r["from"]) for r in ctx["records"]}["relation/70"] == (17.5, "satellite")


def test_local_width_needs_consistent_frontage_and_preserves_metadata():
    from hydcity.roads import fit_local_streets, Edge
    e = Edge(1, 1, 2, [(0, 0), (50, 0)], {"highway": "residential"}, 6, "class", False, True, 50)
    fit_local_streets([e], [box(22, 2.9, 25, 10)], {})
    assert e.width == 6
    row = [box(3, 2.9, 48, 10)]
    fit_local_streets([e], row, {1})
    assert e.width == 6
    fit_local_streets([e], row, {})
    assert (e.width, e.width_source) == (4.9, "frontage-estimate")
    e.width, e.width_source = 6, "width"
    fit_local_streets([e], row, {})
    assert e.width == 6


def test_lane_and_carriageway_evidence():
    from hydcity.roads import lane_count
    t = {"highway": "primary", "lanes:forward": "2", "lanes:backward": "1"}
    assert lane_count(t, False) == 3
    assert road_width({**t, "width:carriageway": "8 m", "width": "11"}, False) == (8, "width")
    assert road_width({**t, "width": "nan"}, False)[1] == "lanes"


def test_only_restriction_obeys_direction_and_car_exceptions():
    from hydcity.roads import Edge, turn_bans
    edges = [Edge(n, 2, n+10, [], {}, 4, "class", True, True) for n in (4, 5)]
    rel = {"tags": {"type": "restriction", "restriction": "only_left_turn"},
           "members": [{"type": "way", "role": "from", "ref": 1},
                       {"type": "node", "role": "via", "ref": 2},
                       {"type": "way", "role": "to", "ref": 4}]}
    assert turn_bans(edges, [rel]) == [(1, 2, 5)]
    rel["tags"]["except"] = "bicycle;motorcar"
    assert not turn_bans(edges, [rel])


def test_narrowed_road_is_not_painted_with_lanes_too_thin_to_use():
    from hydcity.build import painted_lanes
    from hydcity.roads import Edge

    road = lambda width: Edge(1, 1, 2, [(0, 0), (50, 0)], {"highway": "primary", "lanes": "4"}, width, "separation", True, True, 50)
    assert painted_lanes(road(13.8)) == 4
    assert painted_lanes(road(7.8)) == 2


def test_restrictions_along_a_connecting_road_are_reported():
    from hydcity.roads import unsupported_bans

    def rel(i, kind):
        return {"id": i, "tags": {"type": "restriction", "restriction": "no_u_turn"}, "members": [
            {"role": "from", "type": "way", "ref": 1}, {"role": "via", "type": kind, "ref": 2}, {"role": "to", "type": "way", "ref": 3}]}
    assert unsupported_bans([rel(10, "way"), rel(11, "node")]) == [10]
