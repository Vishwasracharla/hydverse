"""Writes the merged buildings of one game map to a small file, so the map builds without the regional downloads.

Heights are keyed by OpenStreetMap ID. Buildings that OpenStreetMap lacks carry their own outline.
"""
from __future__ import annotations

import gzip
import json
import sys
from collections import Counter
from pathlib import Path

import geopandas as gpd
import shapely

from ..build import Tiles
from .area import elements

FROM = {"tagged height": "height", "tagged floors": "levels", "satellite": "satellite", "satellite, at least": "satellite-min", "footprint guess": "estimated"}


def main(cache: Path, folder: Path) -> None:
    config = json.loads((folder / "source.json").read_text("utf8"))
    g = gpd.read_parquet(cache / "buildings.parquet")
    region = Tiles(config).bounds()
    from ..source import Projection

    proj = Projection(config["projection"], config["origin"]["lon"], config["origin"]["lat"])
    c = g.geometry.representative_point()
    g = g[shapely.contains_xy(region.buffer(30), c.x - proj.east, proj.north - c.y)]
    wgs = g.geometry.to_crs(4326)
    known, extra = {}, []
    for row, shape in zip(g.itertuples(), wgs):
        height = [round(float(row.height_m), 1), FROM[row.height_from]]
        if isinstance(row.osm_id, str) and row.osm_id:
            known[row.osm_id] = height
            continue
        for part in getattr(shape, "geoms", [shape]):
            if part.geom_type == "Polygon":
                extra.append({
                    "id": f"{'google' if 'Google' in row.dataset else 'microsoft'}/{row.gers if isinstance(row.gers, str) and row.gers else row.record}",
                    "h": height, "ring": [[round(x, 6), round(y, 6)] for x, y in part.exterior.coords[:-1]],
                })
    extra.sort(key=lambda e: (e["id"], e["ring"]))
    points: dict[str, list] = {}
    kinds = {("highway", "traffic_signals"): "signal", ("highway", "crossing"): "crossing", ("highway", "bus_stop"): "busstop", ("highway", "street_lamp"): "lamp", ("natural", "tree"): "tree"}
    inside = region.buffer(30)
    for e in elements(cache).values():
        if e["type"] == "node":
            for (k, v), kind in kinds.items():
                if e.get("tags", {}).get(k) == v and shapely.contains_xy(inside, *proj.local(e["lon"], e["lat"])):
                    points.setdefault(kind, []).append([e["id"], round(e["lon"], 7), round(e["lat"], 7)])
    data = {
        "points": {k: sorted(v) for k, v in sorted(points.items())},
        "license": "ODbL-1.0", "attribution": "© OpenStreetMap contributors, Overture Maps Foundation, Google Open Buildings, Microsoft",
        "heights": "Google Open Buildings 2.5D Temporal 2023. Contains modified Copernicus Sentinel data processed by the European Space Agency.",
        "osm": dict(sorted(known.items())), "extra": extra,
    }
    raw = json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode()
    (folder / "buildings.json.gz").write_bytes(gzip.compress(raw, 9, mtime=0))
    print({k: len(v) for k, v in points.items()})
    print(len(known), "known", len(extra), "extra", Counter(e["h"][1] for e in extra), Counter(h[1] for h in known.values()), (folder / "buildings.json.gz").stat().st_size)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
