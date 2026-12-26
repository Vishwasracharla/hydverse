"""Cuts the ground heights for the game map out of the global GEDTM30 terrain model.

Run with: uv run --all-groups python -m hydcity.regional.elevation
"""
from __future__ import annotations

import gzip
import json
import os
from pathlib import Path

import numpy as np
import rasterio
from rasterio.windows import from_bounds

ROOT = Path(__file__).resolve().parents[4]
BASE = "https://s3.opengeohub.org/global/dtm/v1.2/gedtm_rf_{}_30m_s_20060101_20151231_go_epsg.4326.3855_v1.2.tif"
MARGIN = 0.006


def main() -> None:
    os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_USERAGENT="osm-tile-compiler/0.1", GDAL_HTTP_TIMEOUT="40")
    folder = ROOT / "maps/hyd-bridge"
    b = json.loads((folder / "source.json").read_text("utf8"))["bbox"]
    out = {
        "source": "GEDTM30 v1.3.1, OpenLandMap and OpenGeoHub, 2026-12-18", "url": "https://zenodo.org/records/25388087", "raster": BASE.format("m"),
        "license": "CC BY 4.0", "attribution": "Ground height: GEDTM30, OpenLandMap / OpenGeoHub (CC BY 4.0)",
        "datum": "EGM2008 height in metres. EPSG:4326 cell centres, about 30 m apart", "unit": "decimetres",
    }
    for name, part in (("ground", "m"), ("uncertainty", "std")):
        with rasterio.open(BASE.format(part)) as d:
            w = from_bounds(b["west"] - MARGIN, b["south"] - MARGIN, b["east"] + MARGIN, b["north"] + MARGIN, d.transform).round_offsets().round_lengths()
            a, t = d.read(1, window=w), d.window_transform(w)
        if not np.isfinite(a).all() or abs(a).max() > 9000:
            raise RuntimeError(f"{name}: the terrain model has gaps here")
        out.update({"west": t[2] + t[0] / 2, "north": t[5] + t[4] / 2, "step": t[0], "rows": a.shape[0], "cols": a.shape[1]})
        out[name] = np.round(a * 10).astype(int).ravel().tolist()
    data = json.dumps(out, separators=(",", ":")).encode()
    (folder / "elevation.json.gz").write_bytes(gzip.compress(data, mtime=0))
    print(out["rows"], out["cols"], len(gzip.compress(data)))


if __name__ == "__main__":
    main()
