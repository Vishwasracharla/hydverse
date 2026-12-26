"""Simple collision shapes for street objects, made from the finished dress files.

One small file holds an upright cylinder or a turned box for each trunk, post, rock and parked vehicle.
Run alone with `python -m hydcity.solids` after the dress files change.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
from collections import Counter
from pathlib import Path

import numpy as np
import shapely
from shapely.strtree import STRtree

FILE = "solids.bin"
SUNK = 0.3  # Shapes start this far below their foot, so none hovers on a slope.
GAP = 0.15  # Free space kept between a shape and any road
HEADROOM = 4.5  # A vehicle on a road needs this much height
DECK = 1.2  # Thickness of a road deck
LOW = 0.6  # Rocks lower than this are left to the wheels.

# Shapes in the model's own space: x, z, half width or radius, half length (0 for a cylinder), height.
# They were measured on the models. Trunks and posts only, so branches and boards never stop a car.
SHAPES = {
    "raintree": [(-0.2, -1.42, 0.18, 0, 3)],
    "jacaranda": [(0.55, -0.15, 0.45, 0, 2.5)],
    "palm": [(-1.05, 0.12, 0.22, 0, 3)],
    "boulder": [(0, 0, 1.0, 1.2, 1.3)],
    "boulders": [(0, 0, 1.05, 0.48, 0.7)],
    "slab": [(0, 0, 0.6, 0.33, 0.48)],
    "lamp": [(0, 0, 0.16, 0, 8)],
    "pole": [(0, 0, 0.17, 0, 8)],
    "signal": [(-0.28, 0, 0.13, 0, 5)],
    "sign": [(-1.2, -0.06, 0.06, 0, 3.2), (1.2, -0.06, 0.06, 0, 3.2)],
    "billboard": [(-2.6, -0.3, 0.14, 0, 7.4), (2.6, -0.3, 0.14, 0, 7.4)],
    "busstop": [(0, -0.33, 1.95, 0.43, 2.2)],
    "foodcart": [(0, 0.15, 0.97, 0.6, 2.2)],
    "utilitybox": [(0, 0, 0.26, 0.22, 1.12)],
    "auto": [(0, 0, 0.7, 1.28, 1.65)],
    "moto": [(0, 0, 0.3, 0.98, 1.05)],
}
# Half width, half length and height of the parked cars, in the order the game deals them out.
CARS = [(0.8, 1.63, 1.31), (0.94, 2.11, 1.27), (0.87, 1.98, 1.35), (0.93, 2.3, 1.76), (0.98, 1.97, 1.57), (1.03, 2.59, 1.69), (0.97, 2.18, 1.34), (0.88, 1.96, 1.04), (1.03, 2.3, 1.73), (0.97, 2.18, 1.38)]
# The game draws these models turned from their stored direction.
EXTRA_TURN = {"signal": math.pi / 2, "sign": -math.pi / 2, "billboard": -math.pi / 2}
ROCKS = {"boulder", "boulders", "slab"}
SOFT = {"bush", "shrubs", "trashcan", "manhole", "wire", "hedge"}  # Nothing to hit


def place(props: dict[str, list]) -> tuple[np.ndarray, list[str]]:
    """World shapes for one zone: x, foot height, z, turn, half width or radius, half height, half length."""
    rows, kinds = [], []
    for kind, items in props.items():
        for i, item in enumerate(items if kind == "traffic" or kind in SHAPES else ()):
            x, y, z, turn, scale = item
            turn += EXTRA_TURN.get(kind, 0)
            for u, v, a, b, h in [(0, 0, *CARS[i % len(CARS)])] if kind == "traffic" else SHAPES[kind]:
                h *= scale
                if kind in ROCKS and h < LOW:
                    continue
                c, s = math.cos(turn), math.sin(turn)
                rows.append((x + (u * c + v * s) * scale, y - SUNK, z + (v * c - u * s) * scale, math.remainder(turn, math.tau), a * scale, (h + SUNK) / 2, b * scale))
                kinds.append(kind)
    return np.array(rows, float).reshape(-1, 7), kinds


def footprints(shapes: np.ndarray, gap: float = 0) -> np.ndarray:
    """Outline of each shape on the ground. A cylinder gets the square around it."""
    x, z, turn = shapes[:, 0], shapes[:, 2], shapes[:, 3]
    a = shapes[:, 4] + gap
    b = np.where(shapes[:, 6] > 0, shapes[:, 6], shapes[:, 4]) + gap
    c, s = np.cos(turn), np.sin(turn)
    ring = [np.stack([x + i * a * c + j * b * s, z + j * b * c - i * a * s], 1) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1), (-1, -1))]
    return shapely.polygons(np.stack(ring, 1))


def road_triangles(folder: Path, manifest: dict) -> np.ndarray:
    """Every road and deck triangle in the compiled tiles, in world space."""
    size, parts = manifest["tileSize"], [np.zeros((0, 3, 3))]
    for t in manifest["tiles"]:
        for layer in ("road", "deck"):
            entry = t["layers"].get(layer)
            if entry:
                data = np.fromfile(folder / t["file"], "<f4", entry["vertices"] * 3, offset=entry["offset"])
                parts.append(data.reshape(-1, 3, 3).astype(float) + [t["x"] * size, 0, t["z"] * size])
    return np.concatenate(parts)


def clear_of_roads(shapes: np.ndarray, roads: np.ndarray) -> np.ndarray:
    """True for shapes that leave every road free. Roads well above or below do not count."""
    keep = np.ones(len(shapes), bool)
    if not len(shapes) or not len(roads):
        return keep
    flat = shapely.polygons(roads[:, [0, 1, 2, 0]][:, :, [0, 2]])
    shape, road = STRtree(flat).query(footprints(shapes, GAP), predicate="intersects")
    foot, top = shapes[shape, 1], shapes[shape, 1] + 2 * shapes[shape, 5]
    low, high = roads[road, :, 1].min(1), roads[road, :, 1].max(1)
    keep[shape[(top > low - DECK) & (foot < high + HEADROOM)]] = False
    return keep


def pack(shapes: np.ndarray, tiles: list[dict], size: float) -> tuple[bytes, list[int]]:
    """Seven 16-bit numbers for each shape, grouped by tile in the order of the manifest. Centimetres, and 1/10000 radians."""
    keys = np.floor(shapes[:, [0, 2]] / size).astype(int)
    order = {(t["x"], t["z"]): i for i, t in enumerate(tiles)}
    tile = np.array([order.get((x, z), -1) for x, z in keys.tolist()], int)
    out = shapes.copy()
    out[:, [0, 2]] -= keys * size
    out[:, 1] += out[:, 5]  # Stored by the middle, as the physics engine wants it.
    out = np.round(out * [100, 100, 100, 1e4, 100, 100, 100])
    if len(out) and np.abs(out).max() > 32767:
        raise ValueError("A street object is too large or too high to store")
    rows = np.argsort(tile, kind="stable")
    rows = rows[tile[rows] >= 0]
    return out[rows].astype("<i2").tobytes(), np.bincount(tile[rows], minlength=len(tiles)).tolist()


def solids(folder: Path) -> dict:
    """Writes the shapes beside the map and records them in its manifest. Safe to run again."""
    manifest = json.loads((folder / "manifest.json").read_text("utf8"))
    zones = json.loads((folder / "dress.json").read_text("utf8"))["zones"]
    parts, kinds, unknown = [np.zeros((0, 7))], [], Counter()
    for zone in zones:
        props = json.loads((folder / zone["file"]).read_text("utf8"))["props"]
        shapes, names = place(props)
        parts.append(shapes)
        kinds += names
        unknown.update({k: len(v) for k, v in props.items() if k not in SHAPES and k not in SOFT and k != "traffic"})
    shapes = np.concatenate(parts)
    keep = clear_of_roads(shapes, road_triangles(folder, manifest))
    payload, counts = pack(shapes[keep], manifest["tiles"], manifest["tileSize"])
    (folder / FILE).write_bytes(payload)
    # The map hash covers the shapes, so a player and a server with different ones cannot meet.
    base = manifest.get("solids", {}).get("baseHash", manifest["mapHash"])
    manifest["solids"] = {"file": FILE, "bytes": len(payload), "counts": counts, "baseHash": base}
    manifest["mapHash"] = hashlib.sha256(base.encode() + payload).hexdigest()
    (folder / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":"), ensure_ascii=False), "utf8")
    report = {
        "shapes": sum(counts), "bytes": len(payload), "mostInOneTile": max(counts, default=0), "kept": dict(Counter(k for k, ok in zip(kinds, keep) if ok)),
        "droppedNearRoads": dict(Counter(k for k, ok in zip(kinds, keep) if not ok)), "withoutShape": dict(unknown), "mapHash": manifest["mapHash"][:12],
    }
    print("solids", json.dumps(report))
    return manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(prog="hydcity.solids")
    parser.add_argument("map", nargs="?", default="hyd-bridge")
    sys.exit(0 if solids(Path(__file__).resolve().parents[3] / "apps/web/public/maps" / parser.parse_args().map) else 1)
