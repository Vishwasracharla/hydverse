"""What the game shows beyond the loaded tiles: simple blocks for every building of some size, and a picture of the ground.

Visual only. Positions, heights and colours are the same as in the tiles, so the change from far to near is hard to see.
"""
from __future__ import annotations

import gzip
import json
import math
from collections import defaultdict
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from shapely.geometry import Polygon

from .mesh import fill, polygons, walls
from .style import classify, wall_colour

UNIT = 0.05  # Metres per stored step
METRES = 4  # Ground covered by one pixel
SOIL, GRASS, WOOD, ROAD, WATER = (134, 110, 86), (108, 116, 72), (74, 88, 52), (84, 84, 86), (62, 82, 84)


def beyond(ctx: dict, file: Path) -> list:
    """Buildings past the edge of the map, in the same form as the ones inside."""
    if not file.exists():
        return []
    found = []
    for source, height, _, ring in json.loads(gzip.decompress(file.read_bytes()))["buildings"]:
        shape = Polygon(ring).buffer(0)
        if shape.geom_type != "Polygon" or shape.is_empty:
            continue
        c = shape.representative_point()
        base = ctx["terrain"].ground(c.x, c.y)
        found.append((str(source), {}, shape, height, shape.area, base, base - 6, classify(str(source), {}, shape.area, height, None, None, math.inf)))
    return found


def blocks(ctx: dict, outside: list) -> tuple[bytes, list]:
    size, parts = ctx["config"]["tileSize"], defaultdict(lambda: ([], []))
    for _, _, shape, height, area, base, low, look in [*ctx["footprints"], *outside]:
        if height < 9 and area < 400 or area < 50:
            continue
        c = shape.representative_point()
        square = (math.floor(c.x / size), math.floor(c.y / size))
        key = ctx["tiles"].key(c.x, c.y) if ctx["region"].contains(c) else square
        shape = shape.simplify(1.2)
        colour = wall_colour(look)
        side, uv = walls(shape, low - 1, base + height, base)
        uv = uv.copy()
        uv[..., 1] = np.maximum(uv[..., 1], 0)
        if look["kind"] in ("office", "tower"):
            uv[..., 0] = -uv[..., 0] - 14.4
        roof = fill(shape, base + height)
        for tris, t, tone in ((side, uv, colour), (roof, np.zeros((len(roof), 3, 2)), tuple(int(v * 0.8) for v in colour))):
            p = np.round((tris - [key[0] * size, 0, key[1] * size]) / UNIT).reshape(-1, 3)
            row = np.zeros(len(p), np.dtype([("p", "<i2", 3), ("t", "<i2", 2), ("c", "u1", 4)]))
            row["p"], row["t"], row["c"] = np.clip(p, -32768, 32767), np.clip(np.round(t.reshape(-1, 2) * 10), -32768, 32767), (*tone, 255)
            parts[key][0 if height >= 18 else 1].append(row)
    payload, index = bytearray(), []
    for key in sorted({*ctx["tiles"].keys, *parts}):
        both = parts[key]
        entry = [*key]
        for rows in both:
            data = np.concatenate(rows).tobytes() if rows else b""
            entry += [len(payload) // 14, len(data) // 14]
            payload += data
        index.append(entry)
    return bytes(payload), index


def ground(ctx: dict, out: Path) -> dict:
    """A plain picture of the land from above, softened so it reads as ground and not as a map."""
    x0, z0, x1, z1 = ctx["region"].bounds
    w, h = int((x1 - x0) / METRES), int((z1 - z0) / METRES)
    noise = np.random.default_rng(7)
    patchy = sum(np.asarray(Image.fromarray(noise.integers(0, 255, (max(2, h // k), max(2, w // k)), "uint8")).resize((w, h), Image.BICUBIC), float) * a for k, a in ((6, 0.3), (20, 0.4), (70, 0.3))) / 255
    mix = np.clip((patchy - 0.42) * 4, 0, 1)[..., None]
    picture = Image.fromarray((np.array(SOIL) * (1 - mix) + np.array(GRASS) * mix).astype("uint8"))
    draw = ImageDraw.Draw(picture)
    at = lambda ring: [((x - x0) / METRES, (z - z0) / METRES) for x, z in ring.coords]

    def paint(shape, colour):
        for p in polygons(shape):
            if not p.interiors:
                draw.polygon(at(p.exterior), fill=colour)
                continue
            # A road network surrounds whole blocks, which must stay open.
            mask = Image.new("L", picture.size)
            pen = ImageDraw.Draw(mask)
            pen.polygon(at(p.exterior), fill=255)
            for hole in p.interiors:
                pen.polygon(at(hole), fill=0)
            picture.paste(colour, (0, 0), mask)

    for _, tags, shape in sorted(ctx["areas"], key=lambda a: -a[2].area):
        if tags.get("landuse") in ("forest",) or tags.get("natural") in ("wood", "scrub"):
            paint(shape, WOOD)
        elif tags.get("leisure") in ("park", "garden", "golf_course", "pitch") or tags.get("landuse") in ("grass", "meadow"):
            paint(shape, GRASS)
    # Trees are too many to draw far away, so their crowns are painted.
    for f in out.glob("dress-*.json"):
        props = json.loads(f.read_text("utf8"))["props"]
        for kind in ("raintree", "jacaranda", "palm"):
            for x, _, z, _, scale in props.get(kind, []):
                a, b, r = (x - x0) / METRES, (z - z0) / METRES, 1.1 * scale
                draw.ellipse([a - r, b - r, a + r, b + r], fill=WOOD)
    paint(ctx["ground_roads"], ROAD)
    for _, _, shape, *_, look in ctx["footprints"]:
        paint(shape, (150, 143, 132))
    paint(ctx["lake"], WATER)
    picture.filter(ImageFilter.GaussianBlur(0.6)).save(out / "ground.jpg", quality=82)
    return {"file": "ground.jpg", "x0": x0, "z0": z0, "x1": x1, "z1": z1}


def skyline(ctx: dict, out: Path, horizon: Path) -> None:
    payload, index = blocks(ctx, beyond(ctx, horizon))
    (out / "skyline.bin").write_bytes(payload)
    (out / "skyline.json").write_text(json.dumps({"unit": UNIT, "tiles": index, "ground": ground(ctx, out)}, separators=(",", ":")), "utf8")
    print("skyline", len(payload) // 14 // 3, "triangles", f"{len(payload) / 1e6:.1f} MB")
