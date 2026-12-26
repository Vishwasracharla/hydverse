"""Download only the study area from each open source into a cache folder. Files already there are kept."""
from __future__ import annotations

import gzip
import sys
import tempfile
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import duckdb
import numpy as np
import rasterio
from rasterio.merge import merge

from .area import BOX, OVERTURE, to_utm

AGENT = {"User-Agent": "osm-tile-compiler/0.1"}
SNAPSHOT = "2026-12-26T00:00:00Z"
OSM = {
    "a": 'way[highway];relation[type=restriction];way[railway];node[railway];way[man_made=bridge];node[highway~"traffic_signals|crossing|bus_stop|mini_roundabout|street_lamp"];node[place];node[barrier];way[barrier];way[power];node[power];node[natural];',
    "b": 'way[building];relation[building];way["building:part"];',
    "c": "way[natural];way[waterway];way[leisure];way[landuse];way[amenity];relation[type=multipolygon][!building];node[amenity];node[shop];node[tourism];node[public_transport];node[office];",
}
MICROSOFT = "https://minedbuildings.z5.web.core.windows.net/global-buildings/2026-02-03/global-buildings.geojsonl/RegionName=India/quadkey=123301331/part-00073-4feead82-d499-422b-94cb-c036c212127a.c000.csv.gz"
GOOGLE = "https://storage.googleapis.com/open-buildings-data/v3/polygons_s2_level_6_gzip_no_header/3bcb_buildings.csv.gz"
HEIGHTS = "https://storage.googleapis.com/open-buildings-temporal-data/v1/geotiffs/3bcbc_2023_06_30/tile_{}.tif"
HEIGHT_TILES = ("AiQBORYndr0", "8qaURWYP6Fk", "f00yNfQ-CZo", "0PX-jEEaiBo")
DEM = "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N17_00_E078_00_DEM/Copernicus_DSM_COG_10_N17_00_E078_00_DEM.tif"
BUILDING_MAP = "s3://us-west-2.opendata.source.coop/tge-labs/openbuildingmap/building.123301.parquet"
WITHIN = f"bbox.xmin<{BOX['east']} and bbox.xmax>{BOX['west']} and bbox.ymin<{BOX['north']} and bbox.ymax>{BOX['south']}"


def database(folder: str = ":memory:") -> duckdb.DuckDBPyConnection:
    c = duckdb.connect(folder)
    c.execute("install httpfs; load httpfs; install spatial; load spatial; set s3_region='us-west-2'; set enable_progress_bar=false")
    return c


def save(url: str, to: Path) -> None:
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=120) as r, open(to, "wb") as f:
        while block := r.read(1 << 20):
            f.write(block)


def osm(part: str, out: Path) -> None:
    box = f"{BOX['south']},{BOX['west']},{BOX['north']},{BOX['east']}"
    query = f'[out:json][timeout:170][bbox:{box}][date:"{SNAPSHOT}"];({OSM[part]});out body;>;out skel qt;'
    request = urllib.request.Request("https://overpass-api.de/api/interpreter", urllib.parse.urlencode({"data": query}).encode(), AGENT)
    with urllib.request.urlopen(request, timeout=300) as r:
        body = r.read()
    if not body.rstrip().endswith(b"}") or b'"remark"' in body[-400:]:
        raise RuntimeError(f"Incomplete OpenStreetMap extract, part {part}")
    out.write_bytes(gzip.compress(body))


def overture(kind: str, out: Path) -> None:
    theme = "buildings" if kind.startswith("building") else "transportation"
    database().execute(f"copy (select * from read_parquet('s3://overturemaps-us-west-2/release/{OVERTURE}/theme={theme}/type={kind}/*', hive_partitioning=1) where {WITHIN}) to '{out}' (format parquet)")


def building_map(out: Path) -> None:
    database().execute(f"copy (select * from read_parquet('{BUILDING_MAP}') where {WITHIN}) to '{out}' (format parquet)")


def microsoft(out: Path) -> None:
    with tempfile.TemporaryDirectory() as t:
        save(MICROSOFT, raw := Path(t) / "m.csv.gz")
        filter_microsoft(raw, out)


def filter_microsoft(raw: Path, out: Path) -> None:
    database().execute(f"""copy (with g as (select st_geomfromgeojson(j->'geometry') g, (j->'properties'->>'height')::double h, (j->'properties'->>'confidence')::double c
        from (select json j from read_json_objects('{raw}', format='newline_delimited', compression='gzip')))
        select st_aswkb(g) geometry, h height, c confidence from g
        where st_x(st_centroid(g)) between {BOX['west']} and {BOX['east']} and st_y(st_centroid(g)) between {BOX['south']} and {BOX['north']}) to '{out}' (format parquet)""")


def google(out: Path) -> None:
    with tempfile.TemporaryDirectory() as t:
        save(GOOGLE, raw := Path(t) / "g.csv.gz")
        filter_google(raw, out)


def filter_google(raw: Path, out: Path) -> None:
    database().execute(f"""copy (select lat, lon, area, confidence, st_aswkb(st_geomfromtext(wkt)) geometry, code from
        read_csv('{raw}', header=false, columns={{'lat':'double','lon':'double','area':'double','confidence':'double','wkt':'varchar','code':'varchar'}})
        where lat between {BOX['south']} and {BOX['north']} and lon between {BOX['west']} and {BOX['east']}) to '{out}' (format parquet)""")


def heights(out: Path) -> None:
    with tempfile.TemporaryDirectory() as t:
        files = [Path(t) / f"{k}.tif" for k in HEIGHT_TILES]
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(lambda kf: save(HEIGHTS.format(kf[0]), kf[1]), zip(HEIGHT_TILES, files)))
        crop_heights(files, out)


def crop_heights(files: list[Path], out: Path) -> None:
    w, s = to_utm.transform(BOX["west"], BOX["south"])
    e, n = to_utm.transform(BOX["east"], BOX["north"])
    bounds = (np.floor(w) - 100, np.floor(s) - 100, np.ceil(e) + 100, np.ceil(n) + 100)
    sources = [rasterio.open(f) for f in files]
    data, transform = merge(sources, bounds=bounds, res=1.0, resampling=rasterio.enums.Resampling.average)
    profile = sources[0].profile | {"width": data.shape[2], "height": data.shape[1], "transform": transform, "predictor": 3}
    with rasterio.open(out, "w", **profile) as f:
        f.write(data)


def elevation(out: Path) -> None:
    with rasterio.open(DEM) as f:
        window = f.window(BOX["west"] - 0.01, BOX["south"] - 0.01, BOX["east"] + 0.01, BOX["north"] + 0.01).round_offsets().round_lengths()
        data = f.read(1, window=window)
        profile = f.profile | {"width": data.shape[1], "height": data.shape[0], "transform": f.window_transform(window), "blockxsize": 256, "blockysize": 256}
    with rasterio.open(out, "w", **profile) as f:
        f.write(data, 1)


def run(cache: Path) -> None:
    cache.mkdir(parents=True, exist_ok=True)
    jobs = {f"osm_{p}.json.gz": (lambda out, p=p: osm(p, out)) for p in OSM}
    jobs |= {f"ov_{k}.parquet": (lambda out, k=k: overture(k, out)) for k in ("building", "building_part", "segment", "connector")}
    jobs |= {"obm.parquet": building_map, "microsoft.parquet": microsoft, "google.parquet": google, "google_height_2023_1m.tif": heights, "elevation.tif": elevation}

    def one(item):
        name, job = item
        if (cache / name).exists():
            return f"kept {name}"
        part = cache / f".part-{name}"
        job(part)
        part.rename(cache / name)
        return f"fetched {name}"

    with ThreadPoolExecutor(3) as pool:
        for line in pool.map(one, jobs.items()):
            print(line, flush=True)


if __name__ == "__main__":
    run(Path(sys.argv[1]))
