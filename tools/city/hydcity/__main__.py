from __future__ import annotations

import argparse
import gzip
import json
import os
import sys
from pathlib import Path

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")  # The terrain solver is twice as fast without waiting threads. Must come before numpy.

from .build import compile_map, write
from .checks import run
from .dress import dress
from .skyline import skyline
from .solids import solids
from .source import load

ROOT = Path(__file__).resolve().parents[3]


def main() -> int:
    parser = argparse.ArgumentParser(prog="hydcity")
    parser.add_argument("map", nargs="?", default="hyd-bridge")
    parser.add_argument("--accept-source", action="store_true", help="record the checksum of a newly reviewed extract")
    parser.add_argument("--overlay", action="store_true", help="also draw top-down pictures in artifacts/map")
    args = parser.parse_args()
    folder = ROOT / "maps" / args.map
    elements, config = load(folder, folder / ".cache" / "extract.json", accept_new=args.accept_source)
    extra = folder / "buildings.json.gz"
    merged = json.loads(gzip.decompress(extra.read_bytes())) if extra.exists() else None
    relief = folder / "elevation.json.gz"
    elevation = json.loads(gzip.decompress(relief.read_bytes())) if relief.exists() else None
    marks = folder / "landmarks.json"
    corrections = json.loads((folder / "corrections.json").read_text("utf8"))
    single = folder / "buildings.json"
    corrections["buildings"] = json.loads(single.read_text("utf8"))["buildings"] if single.exists() else {}
    ctx = compile_map(elements, config, corrections, merged, elevation, folder / ".cache")
    checks = run(ctx)
    manifest = write(ctx, ROOT / "apps/web/public/maps" / args.map, checks)
    dress(ctx, ROOT / "apps/web/public/maps" / args.map, json.loads(marks.read_text("utf8")) if marks.exists() else {"landmarks": []})
    skyline(ctx, ROOT / "apps/web/public/maps" / args.map, folder / "horizon.json.gz")
    manifest = solids(ROOT / "apps/web/public/maps" / args.map)
    if args.overlay:
        from .overlay import draw
        draw(ctx, ROOT / "artifacts/map/overview.png")
        draw(ctx, ROOT / "artifacts/map/corridor.png", (-1536, -2304, -700, -900))
        draw(ctx, ROOT / "artifacts/map/bridge-west.png", (-520, -330, 640, 330))
        draw(ctx, ROOT / "artifacts/map/bridge-east.png", (1400, 300, 2048, 900))
        draw(ctx, ROOT / "artifacts/map/gachibowli.png", (-3400, -1450, -1850, 0))
    for r in checks["results"]:
        print(("ok  " if r["passed"] else "FAIL"), r["name"], json.dumps(r["detail"], default=str)[:900])
    print(json.dumps(manifest["report"])[:1500])
    size = sum(t["bytes"] for t in manifest["tiles"]) / 1e6
    print(f"{len(manifest['tiles'])} tiles, {manifest['triangles']} triangles, {size:.1f} MB, hash {manifest['mapHash'][:12]}")
    return 0 if checks["passed"] else 1


sys.exit(main())
