"""Writes the larger buildings around a game map, so the city goes on beyond its edge. They can be seen but not reached.

Usage: python -m hydcity.regional.horizon <regional cache> <map folder>
"""
from __future__ import annotations

import gzip
import json
import sys
from pathlib import Path

import geopandas as gpd
import shapely

from ..build import Tiles
from ..source import Projection
from .export import FROM

REACH = 5000  # Metres past the edge of the map
TALL, WIDE = 13.0, 1500.0  # Metres, and square metres of ground


def main(cache: Path, folder: Path) -> None:
    config = json.loads((folder / "source.json").read_text("utf8"))
    region = Tiles(config).bounds()
    proj = Projection(config["projection"], config["origin"]["lon"], config["origin"]["lat"])
    g = gpd.read_parquet(cache / "buildings.parquet")
    c = g.geometry.representative_point()
    x, z = c.x - proj.east, proj.north - c.y
    away = shapely.distance(shapely.points(x, z), region)
    g = g[(away > 30) & (away < REACH) & ((g.height_m >= TALL) | ((g.geometry.area > WIDE) & (g.height_m >= 7)))]
    rows = []
    for row in g.itertuples():
        for part in getattr(row.geometry.simplify(2.0), "geoms", [row.geometry.simplify(2.0)]):
            if part.geom_type == "Polygon" and part.area > 60:
                rows.append([row.osm_id or row.gers or row.record, round(float(row.height_m), 1), FROM[row.height_from], [[round(a - proj.east, 1), round(proj.north - b, 1)] for a, b in part.exterior.coords[:-1]]])
    rows.sort(key=lambda r: (str(r[0]), r[3]))
    data = {"license": "ODbL-1.0", "attribution": "© OpenStreetMap contributors, Overture Maps Foundation, Google Open Buildings, Microsoft", "reachMetres": REACH, "buildings": rows}
    (folder / "horizon.json.gz").write_bytes(gzip.compress(json.dumps(data, separators=(",", ":")).encode(), 9, mtime=0))
    print(len(rows), "buildings beyond the map,", (folder / "horizon.json.gz").stat().st_size, "bytes")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
