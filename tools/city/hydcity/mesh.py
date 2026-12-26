"""Triangle helpers. Every coordinate is global metres until export."""
from __future__ import annotations

import mapbox_earcut as earcut
import numpy as np
from shapely.geometry.base import BaseGeometry
from shapely.geometry.polygon import orient


def polygons(geometry: BaseGeometry):
    if geometry.is_empty:
        return
    for g in getattr(geometry, "geoms", [geometry]):
        if g.geom_type == "Polygon" and g.area > 1e-4:
            yield g
        elif hasattr(g, "geoms"):
            yield from polygons(g)


def face_up(tris: np.ndarray) -> np.ndarray:
    """Winds triangles so their normals point up."""
    e1, e2 = tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0]
    down = e1[:, 2] * e2[:, 0] - e1[:, 0] * e2[:, 2] < 0
    tris[down] = tris[down][:, [0, 2, 1]]
    return tris


def fill(geometry: BaseGeometry, y: float) -> np.ndarray:
    out = []
    for p in polygons(geometry):
        rings = [np.array(r.coords[:-1]) for r in (p.exterior, *p.interiors)]
        flat = np.vstack(rings).astype(np.float64)
        index = earcut.triangulate_float64(flat, np.cumsum([len(r) for r in rings]).astype(np.uint32))
        xz = flat[index].reshape(-1, 3, 2)
        out.append(np.stack([xz[..., 0], np.full(xz.shape[:2], y), xz[..., 1]], -1))
    return face_up(np.concatenate(out)) if out else np.zeros((0, 3, 3))


def quads(a, b, c, d) -> np.ndarray:
    """Two triangles per a-b-c-d quad."""
    return np.concatenate([np.stack([a, b, c], 1), np.stack([a, c, d], 1)])


def lift(xz: np.ndarray, y) -> np.ndarray:
    return np.column_stack([xz[:, 0], np.broadcast_to(y, len(xz)), xz[:, 1]])


def walls(geometry: BaseGeometry, low: float, high, base: float | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Outward-facing walls with (metres along, metres above base) texture coordinates.

    high is one height, or a function of x and z. Anything below base has a negative second coordinate.
    """
    base = low if base is None else base
    top = high if callable(high) else lambda x, z: np.full(len(x), high)
    tris, uvs = [], []
    for p in polygons(geometry):
        p = orient(p, 1.0)
        for ring in (p.exterior, *p.interiors):
            c = np.array(ring.coords)
            a, b = c[:-1], c[1:]
            run = np.concatenate([[0], np.cumsum(np.linalg.norm(b - a, axis=1))])
            tris.append(quads(lift(b, low), lift(a, low), lift(a, top(*a.T)), lift(b, top(*b.T))))
            u0, u1, z = run[:-1], run[1:], np.full(len(a), low - base)
            uv = lambda u, v: np.column_stack([u, v])
            uvs.append(quads(uv(u1, z), uv(u0, z), uv(u0, top(*a.T) - base), uv(u1, top(*b.T) - base)))
    if not tris:
        return np.zeros((0, 3, 3)), np.zeros((0, 3, 2))
    return np.concatenate(tris), np.concatenate(uvs)


def prism(a: np.ndarray, b: np.ndarray, ra: float, rb: float, sides: int) -> np.ndarray:
    """Tapered bar from a to b."""
    axis = (b - a) / np.linalg.norm(b - a)
    side = np.cross(axis, [0, 1, 0] if abs(axis[1]) < 0.9 else [1, 0, 0])
    side /= np.linalg.norm(side)
    up = np.cross(axis, side)
    t = np.linspace(0, 2 * np.pi, sides + 1)
    ring = np.outer(np.cos(t), side) + np.outer(np.sin(t), up)
    p, q = a + ring * ra, b + ring * rb
    return quads(p[:-1], p[1:], q[1:], q[:-1])
