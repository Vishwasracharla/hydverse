"""Counts what the sources hold for each neighbourhood. Every figure is measured from the downloaded files."""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import rasterio
import shapely
from rasterio.warp import transform as warp

from .area import CRS, TARGETS, Regions, elements, to_utm
from .fetch import database

DRIVABLE = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service", "road"}
MAIN = {"motorway", "trunk", "primary", "secondary", "tertiary"}
POINTS = {
    "trafficSignals": lambda t: t.get("highway") == "traffic_signals", "crossings": lambda t: t.get("highway") == "crossing",
    "busStops": lambda t: t.get("highway") == "bus_stop", "streetLamps": lambda t: t.get("highway") == "street_lamp",
    "trees": lambda t: t.get("natural") == "tree", "gates": lambda t: t.get("barrier") in ("gate", "lift_gate"),
    "powerPolesAndTowers": lambda t: t.get("power") in ("pole", "tower"),
}


def audit(cache: Path) -> dict:
    osm = elements(cache)
    regions = Regions(osm)
    buildings = gpd.read_parquet(cache / "buildings.parquet")
    out: dict = {"regions": {}, "standIns": regions.stand_ins}

    nodes = {k[1]: to_utm.transform(e["lon"], e["lat"]) for k, e in osm.items() if k[0] == "node"}
    roads = []
    for (kind, ident), e in osm.items():
        t = e.get("tags", {})
        if kind != "way" or re.sub("_link$", "", t.get("highway", "")) not in DRIVABLE:
            continue
        line = [nodes[n] for n in e["nodes"] if n in nodes]
        # Long roads cross several neighbourhoods, so each piece is counted where it lies.
        for a, b in zip(line, line[1:]):
            roads.append((ident, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, float(np.hypot(b[0] - a[0], b[1] - a[1])), t))
    where = regions.of([r[1] for r in roads], [r[2] for r in roads])

    c = database()
    c.execute("create macro near(g) as st_length(st_transform(g,'EPSG:4326','EPSG:32644',always_xy:=true))")
    segments = c.execute(f"""select st_x(st_centroid(geometry)) x, st_y(st_centroid(geometry)) y, near(geometry) m, width_rules is not null w,
        sources[1].dataset d, class from '{cache}/ov_segment.parquet' where subtype='road'""").df()
    e, n = to_utm.transform(segments["x"].to_numpy(), segments["y"].to_numpy())
    segments["region"] = regions.of(e, n)

    spots = [(e["lon"], e["lat"], e["tags"]) for (k, _), e in osm.items() if k == "node" and e.get("tags")]
    spot_where = regions.of(*to_utm.transform([s[0] for s in spots], [s[1] for s in spots]))
    # Buildings near a mapped road, to show where streets may be missing.
    lines = [shapely.LineString([nodes[n] for n in osm[("way", w)]["nodes"] if n in nodes]) for w in sorted({r[0] for r in roads})]
    tree = shapely.STRtree(lines)
    away = tree.query_nearest(buildings.geometry.to_numpy(), return_distance=True, all_matches=False)[1]

    with rasterio.open(cache / "elevation.tif") as f:
        ground = f.read(1)
        rows, cols = np.mgrid[0:f.height, 0:f.width]
        xs, ys = rasterio.transform.xy(f.transform, rows.ravel(), cols.ravel())
        ge, gn = to_utm.transform(np.array(xs), np.array(ys))
    ground_where = regions.of(ge, gn)

    def summary(name: str | None) -> dict:
        b = buildings if name is None else buildings[buildings["region"] == name]
        near = away if name is None else away[(buildings["region"] == name).to_numpy()]
        r = [x for x, w in zip(roads, where) if name is None or w == name]
        s = segments if name is None else segments[segments["region"] == name]
        p = [x[2] for x, w in zip(spots, spot_where) if name is None or w == name]
        g = ground.ravel() if name is None else ground.ravel()[ground_where == name]
        km = lambda test: round(sum(x[3] for x in r if test(x[4])) / 1000, 1)
        ways = lambda test: len({x[0] for x in r if test(x[4])})
        return {
            "buildings": {"total": len(b), **{k: int(v) for k, v in b["dataset"].value_counts().items()}},
            "heights": {k: int((b["height_from"] == k).sum()) for k in ("tagged height", "tagged floors", "satellite", "satellite, at least", "footprint guess")},
            "named": int(b["name"].notna().sum()), "useTagged": int((b["use"].notna() & (b["use"] != "yes")).sum()),
            "over60mFromMappedRoad": int((near > 60).sum()),
            "roads": {
                "ways": ways(lambda t: True), "km": km(lambda t: True), "mainKm": km(lambda t: re.sub("_link$", "", t["highway"]) in MAIN),
                "residentialKm": km(lambda t: t["highway"] in ("residential", "living_street", "unclassified")), "serviceWays": ways(lambda t: t["highway"] == "service"),
                "serviceKm": km(lambda t: t["highway"] == "service"), "widthTagKm": km(lambda t: "width" in t), "lanesTagKm": km(lambda t: "lanes" in t),
                "oneWayKm": km(lambda t: t.get("oneway") == "yes"), "namedKm": km(lambda t: "name" in t), "bridgeKm": km(lambda t: t.get("bridge") not in (None, "no")),
                "tunnelKm": km(lambda t: t.get("tunnel") not in (None, "no")), "footpathTagKm": km(lambda t: "sidewalk" in t),
            },
            "overtureRoads": {"segments": len(s), "km": round(float(s["m"].sum()) / 1000, 1), "withWidth": int(s["w"].sum()),
                              "notInOpenStreetMapKm": round(float(s.loc[s["d"] != "OpenStreetMap", "m"].sum()) / 1000, 1)},
            "mapped": {k: sum(map(test, p)) for k, test in POINTS.items()},
            "surfaceElevation": [round(float(g.min()), 1), round(float(g.max()), 1)],
        }

    out["all"] = summary(None)
    for name in TARGETS:
        out["regions"][name] = summary(name)
    dates = c.execute(f"""select sources[1].dataset, count(*), min(sources[1].update_time)[:10], left((median(sources[1].update_time::timestamp))::varchar, 10), max(sources[1].update_time)[:10]
        from '{cache}/ov_building.parquet' group by 1""").fetchall()
    out["updated"] = {d[0]: {"buildings": d[1], "oldest": d[2], "median": d[3], "newest": d[4]} for d in dates}
    out["restrictions"] = sum(1 for e in osm.values() if e["type"] == "relation" and e.get("tags", {}).get("type") == "restriction")

    # How the height image compares with buildings whose height or floors someone recorded.
    check = []
    seen = buildings[(buildings["seen_share"] >= 0.3) & buildings["seen_height"].notna()]
    for kind, truth in (("tagged height", seen["tag_height"]), ("tagged floors", seen["tag_floors"] * 3.3)):
        rows = seen["height_from"] == kind
        for low, high in ((0, 12), (12, 30), (30, 60), (60, 300)):
            k = rows & (truth >= low) & (truth < high)
            if k.any():
                error = (seen["seen_height"] - truth)[k]
                check.append({"against": kind, "from": low, "to": high, "buildings": int(k.sum()), "medianError": round(float(error.median()), 1), "medianSize": round(float(error.abs().median()), 1)})
    out["heightCheck"] = check
    out["merge"] = json.loads((cache / "merge.json").read_text("utf8"))
    return out


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    result = audit(folder)
    (folder.parent / "audit.json").write_text(json.dumps(result, indent=1, ensure_ascii=False) + "\n", "utf8")
    for k, v in {"ALL": result["all"], **result["regions"]}.items():
        print(k, json.dumps(v, ensure_ascii=False))
    print(result["standIns"], result["updated"], result["heightCheck"])
