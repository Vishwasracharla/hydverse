"""Ground heights: a smooth surface fitted to the terrain model, which every road, building and bridge is placed on.

The surface is a grid of flat triangles. All ground geometry is cut along the same triangles, so what is drawn,
what the cars drive on and what the compiler places can never disagree.
"""
from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

import numpy as np
import shapely
from scipy.interpolate import RectBivariateSpline
from scipy.ndimage import map_coordinates
from scipy.sparse import coo_matrix, diags
from scipy.sparse.linalg import LinearOperator, cg, splu
from shapely.geometry import LineString, Point

from .mesh import face_up, fill, polygons

STEP = 16
SHORE = 0.4  # The bank stands this far above the water.
LIFTED = 3.0  # Below this height a ramp follows the ground. Above it, it follows the smoother deck surface.
GRADE = {"major": 0.07, "minor": 0.10, "deck": 0.07}


class Field:
    """Heights on a grid. Each cell is two flat triangles, split from its north-west to its south-east corner."""

    def __init__(self, x0: float, z0: float, values: np.ndarray, step: float = STEP):
        self.x0, self.z0, self.values, self.step = x0, z0, values, step

    def weights(self, x, z):
        rows, cols = self.values.shape
        u, v = (np.asarray(x, float) - self.x0) / self.step, (np.asarray(z, float) - self.z0) / self.step
        i, j = np.clip(np.floor(u), 0, cols - 2).astype(int), np.clip(np.floor(v), 0, rows - 2).astype(int)
        u, v = np.clip(u - i, 0, 1), np.clip(v - j, 0, 1)
        a = j * cols + i
        side = np.where(u >= v, a + 1, a + cols)
        return np.stack([a, side, a + cols + 1], -1), np.stack([1 - np.maximum(u, v), np.abs(u - v), np.minimum(u, v)], -1)

    def __call__(self, x, z):
        index, w = self.weights(x, z)
        h = (self.values.ravel()[index] * w).sum(-1)
        return float(h) if np.ndim(h) == 0 else h


class Smooth(Field):
    """The same grid read as a curved surface, so a deck has no creases where it crosses grid lines."""

    def __init__(self, x0: float, z0: float, values: np.ndarray, step: float = STEP):
        super().__init__(x0, z0, values, step)
        self.spline = RectBivariateSpline(z0 + np.arange(values.shape[0]) * step, x0 + np.arange(values.shape[1]) * step, values)

    def __call__(self, x, z):
        h = self.spline.ev(np.asarray(z, float), np.asarray(x, float))
        return float(h) if np.ndim(h) == 0 else h


class Flat(Field):
    """Level ground at zero, for maps without elevation data."""

    def __init__(self, bounds):
        x0, z0, x1, z1 = bounds
        super().__init__(x0, z0, np.zeros((math.ceil((z1 - z0) / STEP) + 1, math.ceil((x1 - x0) / STEP) + 1)))


def _source(data: dict, proj, x, z) -> tuple[np.ndarray, np.ndarray]:
    lon, lat = proj.lonlat(x, z)
    at = [(data["north"] - np.asarray(lat)) / data["step"], (np.asarray(lon) - data["west"]) / data["step"]]
    grid = lambda k: np.array(data[k], float).reshape(data["rows"], data["cols"]) / 10
    return map_coordinates(grid("ground"), at, order=1, mode="nearest"), map_coordinates(grid("uncertainty"), at, order=1, mode="nearest")


class _Fit:
    """Weighted least squares over the grid nodes."""

    def __init__(self, field: Field):
        self.field, self.n = field, field.values.size
        self.ata, self.atb = None, np.zeros(self.n)
        self.factor, self.last = None, None

    def add(self, points: list[tuple[np.ndarray, np.ndarray, float]], target, weight) -> None:
        """Rows of sum(sign * height(x, z)) = target."""
        m = len(points[0][0])
        if not m:
            return
        rows, cols, values = [], [], []
        w = np.broadcast_to(np.asarray(weight, float), m)
        for x, z, sign in points:
            index, part = self.field.weights(x, z)
            rows.append(np.repeat(np.arange(m), 3))
            cols.append(index.ravel())
            values.append((part * (sign * w)[:, None]).ravel())
        a = coo_matrix((np.concatenate(values), (np.concatenate(rows), np.concatenate(cols))), (m, self.n)).tocsr()
        self.ata = a.T @ a if self.ata is None else self.ata + a.T @ a
        self.atb = self.atb + a.T @ (np.broadcast_to(np.asarray(target, float), m) * w)

    def nodes(self, target: np.ndarray, weight: np.ndarray) -> None:
        d = diags(weight.ravel() ** 2)
        self.ata = d if self.ata is None else self.ata + d
        self.atb = self.atb + weight.ravel() ** 2 * target.ravel()

    def smooth(self, weight: float) -> None:
        """Penalises curvature along rows, columns and both diagonals' cross term."""
        r, c = self.field.values.shape
        k = np.arange(self.n).reshape(r, c)
        for a, b, d in ((k[:, :-2], k[:, 1:-1], k[:, 2:]), (k[:-2], k[1:-1], k[2:])):
            m = a.size
            row = np.tile(np.arange(m), 3)
            q = coo_matrix((np.repeat([weight, -2 * weight, weight], m), (row, np.concatenate([a.ravel(), b.ravel(), d.ravel()]))), (m, self.n)).tocsr()
            self.ata = self.ata + q.T @ q
        m = (r - 1) * (c - 1)
        q = coo_matrix((np.repeat(np.array([1, -1, -1, 1]) * weight * math.sqrt(2), m), (np.tile(np.arange(m), 4), np.concatenate([k[:-1, :-1].ravel(), k[:-1, 1:].ravel(), k[1:, :-1].ravel(), k[1:, 1:].ravel()]))), (m, self.n)).tocsr()
        self.ata = self.ata + q.T @ q

    def solve(self) -> np.ndarray:
        """Factorises once. Later calls, with a few more rows, start from that and are refined to the same accuracy."""
        if self.factor is None:
            self.factor = splu(self.ata.tocsc(), permc_spec="MMD_AT_PLUS_A", diag_pivot_thresh=0.0, options={"SymmetricMode": True})
            self.last = self.factor.solve(self.atb)
        else:
            self.last, failed = cg(self.ata.tocsr(), self.atb, x0=self.last, rtol=1e-8, maxiter=3000, M=LinearOperator((self.n, self.n), self.factor.solve))
            if failed:
                raise RuntimeError("The terrain fit did not converge.")
        return self.last.reshape(self.field.values.shape)


def _samples(lines: list[tuple[LineString, object]], gap: float):
    """Points along lines with the direction there."""
    p, d, tags = [], [], []
    for line, tag in lines:
        s = np.arange(min(gap / 2, line.length / 2), line.length, gap)
        a, b = (shapely.get_coordinates(shapely.line_interpolate_point(line, np.clip(s + o, 0, line.length))) for o in (-1, 1))
        run = np.maximum(1e-6, np.linalg.norm(b - a, axis=1))[:, None]
        p.append((a + b) / 2)
        d.append((b - a) / run)
        tags += [tag] * len(s)
    return np.concatenate(p), np.concatenate(d), np.array(tags, dtype=object)


class Terrain:
    """ground: what stands on the earth follows this. deck: bridges, flyovers and the metro rise from this smoother one."""

    def __init__(self, bounds, data: dict | None = None):
        x0, z0, x1, z1 = bounds
        self.ground: Field = Flat(bounds)
        self.deck: Field = self.ground
        self.levels: list[tuple[object, float]] = []
        self.datum = 0.0
        self.data = data
        self.flat = data is None
        self.report: dict = {"source": None}
        self.bounds = (x0, z0, x1, z1)

    # ---- fitting ----

    def fit_ground(self, proj, lake, lakes: list, roads: list, datum_at) -> None:
        """lakes: (whole outline, surveyed level or None). roads: (line, is major, steepest slope allowed)."""
        if self.flat:
            return
        f = self.ground
        rows, cols = f.values.shape
        X, Z = np.meshgrid(f.x0 + np.arange(cols) * f.step, f.z0 + np.arange(rows) * f.step)
        measured, spread = _source(self.data, proj, X.ravel(), Z.ravel())
        self.datum = float(np.round(_source(self.data, proj, *[np.array([v]) for v in datum_at])[0][0], 1))
        measured = (measured - self.datum).reshape(rows, cols)
        weight = 1 / np.clip(spread, 0.7, 4).reshape(rows, cols)

        target = measured.copy()
        # Each lake is level. Its bed and shore are pinned to it.
        parts = []
        for whole, known in lakes:
            inside = shapely.contains_xy(whole, X, Z)
            if known is not None:
                level = known - self.datum
            elif inside.sum() > 3:
                level = float(np.median(measured[inside]))
            else:
                c = whole.representative_point()
                level = float(_source(self.data, proj, np.array([c.x]), np.array([c.y]))[0][0] - self.datum)
            parts.append((whole, round(level, 2)))
        for p in polygons(lake):
            box = (X >= p.bounds[0]) & (X <= p.bounds[2]) & (Z >= p.bounds[1]) & (Z <= p.bounds[3])
            wet = np.zeros_like(box)
            wet[box] = shapely.contains_xy(p, X[box], Z[box])
            here = p.representative_point()
            level = min(parts, key=lambda q: q[0].distance(here))[1]
            self.levels.append((p, level))
            target[wet], weight[wet] = level + SHORE, 30
        shore = [(p.exterior, level + SHORE) for p, level in self.levels]

        points, along, major = _samples([(l, (m, g)) for l, m, g in roads if l.length > 1], 8.0)
        major, limit = np.array([m for m, _ in major], bool), np.array([g for _, g in major], float)
        across = np.column_stack([-along[:, 1], along[:, 0]])
        x, z = points.T

        base = _Fit(f)
        base.nodes(target, weight)
        base.smooth(3.0)
        for ring, level in shore:
            q, _, _ = _samples([(ring, 0)], 6.0)
            base.add([(q[:, 0], q[:, 1], 1.0)], level, 4.0)
        w = np.where(major, 6.0, 2.5)
        base.add([(x + across[:, 0] * 7, z + across[:, 1] * 7, 1.0), (x - across[:, 0] * 7, z - across[:, 1] * 7, -1.0)], 0, w)  # Level from side to side
        base.add([(x + along[:, 0] * 16, z + along[:, 1] * 16, 1.0), (x, z, -2.0), (x - along[:, 0] * 16, z - along[:, 1] * 16, 1.0)], 0, w)  # No sudden changes of slope
        ata, atb = base.ata, base.atb
        steep = np.zeros(len(x), bool)
        for _ in range(12):
            f.values = base.solve()
            grade = (f(x + along[:, 0] * 8, z + along[:, 1] * 8) - f(x - along[:, 0] * 8, z - along[:, 1] * 8)) / 16
            new = (np.abs(grade) > limit) & ~steep
            if not new.any():
                break
            steep |= new
            base.ata, base.atb = ata, atb
            aim = np.clip(grade, -limit * 0.9, limit * 0.9)
            base.add([(x[steep] + along[steep, 0] * 8, z[steep] + along[steep, 1] * 8, 1.0), (x[steep] - along[steep, 0] * 8, z[steep] - along[steep, 1] * 8, -1.0)], aim[steep] * 16, 40.0)
        f.values = np.round(f.values, 2)  # Whole centimetres, as the game stores them
        moved = f.values - measured
        dry = weight < 20
        self.report = {
            "source": self.data["source"], "license": self.data["license"], "url": self.data["url"], "datumMetresEGM2008": self.datum, "gridMetres": STEP,
            "groundRange": [round(float(f.values.min()), 1), round(float(f.values.max()), 1)],
            "differenceFromSource": {"rms": round(float(np.sqrt((moved[dry] ** 2).mean())), 2), "p95": round(float(np.percentile(np.abs(moved[dry]), 95)), 2), "most": round(float(np.abs(moved[dry]).max()), 1)},
            "lakes": len(self.levels),
        }

    def fit_decks(self, roads: list, chains: dict, tracks: list, rail: float, halls: list) -> None:
        """A surface that equals the ground where decks meet it and spans the dips between."""
        if self.flat:
            return
        g = self.ground
        d = self.deck = Field(g.x0, g.z0, g.values.copy())
        lines = [(c.line, c) for c in chains.values()]
        if not lines and not tracks:
            return
        xs, zs, height, dx, dz, placed = [], [], [], [], [], []
        for line, c in lines + [(t, None) for t in tracks]:
            p, along, _ = _samples([(line, 0)], 8.0)
            placed.append((line, c, p))
            xs.append(p[:, 0]); zs.append(p[:, 1]); dx.append(along[:, 0]); dz.append(along[:, 1])
            height.append(np.full(len(p), rail) if c is None else np.interp(shapely.line_locate_point(line, shapely.points(p)), c.s, c.rel))
        x, z, h, dx, dz = map(np.concatenate, (xs, zs, height, dx, dz))
        # Ground roads that pass below set the clearance.
        under = shapely.STRtree([l for l, *_ in roads])
        near = np.zeros(len(x), bool)
        near[under.query(shapely.points(x, z), predicate="dwithin", distance=11)[0]] = True
        hold = np.where(h < LIFTED, 40.0, 0.12)
        base = _Fit(d)
        base.nodes(g.values, np.full(g.values.shape, 0.05))
        base.smooth(1.5)
        base.add([(x, z, 1.0)], g(x, z), hold)
        base.add([(x + dx * 24, z + dz * 24, 1.0), (x, z, -2.0), (x - dx * 24, z - dz * 24, 1.0)], 0, 14.0)
        if halls:  # Platforms are level.
            q, a, _ = _samples([(l, 0) for l in halls], 8.0)
            base.add([(q[:, 0] + a[:, 0] * 6, q[:, 1] + a[:, 1] * 6, 1.0), (q[:, 0] - a[:, 0] * 6, q[:, 1] - a[:, 1] * 6, -1.0)], 0, 60.0)
        nx, nz = -dz, dx
        base.add([(x + nx * 9, z + nz * 9, 1.0), (x - nx * 9, z - nz * 9, -1.0)], 0, 5.0)
        ata, atb = base.ata, base.atb
        base.add([(x + dx * 12, z + dz * 12, 1.0), (x - dx * 12, z - dz * 12, -1.0)], 0, np.where(h < LIFTED, 0.0, 1.5))  # Straight across a valley, not along it
        # Never lower over the ground than designed, less a small margin, so nothing loses its headroom.
        spare = np.where(near, 0.0, np.clip((h - 3.2) * 0.8, 0.0, 4.0))
        low, steep = np.zeros(len(x), bool), np.zeros(len(x), bool)
        lines_h = lambda k: np.concatenate([np.interp(shapely.line_locate_point(l, shapely.points(p)) + k, c.s, c.rel) if c is not None else np.full(len(p), rail) for l, c, p in placed])
        climb = (lines_h(8) - lines_h(-8)) / 16
        for _ in range(12):
            d.values = base.solve()
            sink = (h > LIFTED) & (d(x, z) < g(x, z) - spare) & ~low
            grade = (d(x + dx * 8, z + dz * 8) - d(x - dx * 8, z - dz * 8)) / 16
            fast = (h > LIFTED - 0.6) & (np.abs(grade + climb) > GRADE["deck"] * 0.98) & ~steep
            if not sink.any() and not fast.any():
                break
            low, steep = low | sink, steep | fast
            base.ata, base.atb = ata, atb
            base.add([(x[low], z[low], 1.0)], g(x[low], z[low]) - spare[low] * 0.6 + 0.12, 14.0)
            aim = np.clip(grade + climb, -GRADE["deck"] * 0.9, GRADE["deck"] * 0.9) - climb
            base.add([(x[steep] + dx[steep] * 8, z[steep] + dz[steep] * 8, 1.0), (x[steep] - dx[steep] * 8, z[steep] - dz[steep] * 8, -1.0)], aim[steep] * 16, 40.0)
        self.deck = Smooth(d.x0, d.z0, np.round(d.values, 2))

    def solve(self, cache, key: list, fit) -> None:
        """Runs fit, or reads its result from an earlier build with exactly the same inputs."""
        if self.flat:
            return
        source = Path(__file__).read_bytes()
        name = hashlib.sha256(source + repr(key).encode() + json.dumps(self.data, sort_keys=True).encode()).hexdigest()[:24]
        file = Path(cache) / f"terrain-{name}.npz" if cache else None
        if file and file.exists():
            with np.load(file) as kept:
                self.ground.values, deck = kept["ground"], kept["deck"]
                rest = json.loads(str(kept["rest"]))
            self.deck = Smooth(self.ground.x0, self.ground.z0, deck)
            self.datum, self.report = rest["datum"], rest["report"]
            self.levels = [(shapely.from_wkb(bytes.fromhex(g)), v) for g, v in rest["levels"]]
            return
        fit()
        if file:
            for old in Path(cache).glob("terrain-*.npz"):
                old.unlink()
            rest = {"datum": self.datum, "report": self.report, "levels": [[shapely.to_wkb(g, hex=True), v] for g, v in self.levels]}
            np.savez_compressed(file, ground=self.ground.values, deck=self.deck.values, rest=json.dumps(rest))

    # ---- use ----

    def level(self, x: float, z: float, default: float) -> float:
        """Water height of the lake at or nearest to a point."""
        if not self.levels:
            return default
        here = Point(x, z)
        return min(self.levels, key=lambda l: l[0].distance(here))[1]

    def rise(self, x, z, h):
        """Height of the surface that something h above its base stands on. It moves from the ground to the deck surface as h grows."""
        t = np.clip((np.asarray(h, float) - 0.4) / 2.6, 0, 1)
        g = self.ground(x, z)
        return g + t * t * (3 - 2 * t) * (self.deck(x, z) - g)

    def lay(self, tris: np.ndarray, field: Field | None = None) -> np.ndarray:
        """Adds the ground height to triangles that were made flat."""
        if not len(tris):
            return tris
        out = np.array(tris, float)
        x, z = np.round(out[..., 0], 3), np.round(out[..., 2], 3)
        out[..., 0], out[..., 2] = x, z
        out[..., 1] += (field or self.ground)(x, z)
        return out

    def _cells(self, bounds: np.ndarray, field: Field) -> tuple[np.ndarray, np.ndarray]:
        """The surface triangles under each box, as (box number, corners)."""
        s = field.step
        low = np.floor((bounds[:, :2] - [field.x0, field.z0]) / s).astype(int)
        high = np.floor((bounds[:, 2:] - [field.x0, field.z0]) / s).astype(int)
        size = high - low + 1
        count = size.prod(1)
        owner = np.repeat(np.arange(len(bounds)), count)
        k = np.arange(count.sum()) - np.repeat(np.cumsum(count) - count, count)
        a = np.column_stack([low[owner, 0] + k % size[owner, 0], low[owner, 1] + k // size[owner, 0]]) * s + [field.x0, field.z0]
        cells = np.concatenate([a[:, None] + [[0, 0], [s, 0], [s, s]], a[:, None] + [[0, 0], [s, s], [0, s]]]).astype(float)
        return np.concatenate([owner, owner]), cells

    def drape(self, area, y: float = 0.0, field: Field | None = None) -> np.ndarray:
        """Fills an area, or a list of small ones, with triangles that follow the surface exactly."""
        parts = [p for g in (area if isinstance(area, list) else [area]) for p in polygons(g)]
        if not parts:
            return np.zeros((0, 3, 3))
        if self.flat:
            return np.concatenate([fill(p, y) for p in parts])
        f = field or self.ground
        shapes = np.array(parts, dtype=object)
        owner, cells = self._cells(shapely.bounds(shapes), f)
        squares = shapely.polygons(cells)
        shapely.prepare(shapes)
        whole = shapely.covers(shapes[owner], squares)
        touch = ~whole & shapely.intersects(shapes[owner], squares)
        out = []
        if whole.any():
            q = cells[whole]
            out.append(np.stack([q[..., 0], np.full(q.shape[:2], y), q[..., 1]], -1))
        out += [t for piece in shapely.intersection(shapes[owner][touch], squares[touch]) if len(t := fill(piece, y))]
        return self.lay(face_up(np.concatenate(out)), f) if out else np.zeros((0, 3, 3))
