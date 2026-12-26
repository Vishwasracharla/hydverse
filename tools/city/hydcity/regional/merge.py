"""One footprint per building, with its source, its height and how much each can be trusted."""
from __future__ import annotations

import re
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
import shapely
import shapely.affinity
from rasterio.features import rasterize
from shapely import STRtree

from .area import BOX, CRS, Regions, elements
from .fetch import database

FLOOR = 3.3
SMALLEST = 8.0
RANK = {"OpenStreetMap": 0, "Google Open Buildings": 1, "Microsoft ML Buildings": 2}
# How well each kind of height is known. Used for display and for choosing what to draw.
# The height image stops at 100 m, so a reading this high means "at least".
CEILING = 85
CONFIDENCE = {"tagged height": 0.9, "tagged floors": 0.75, "satellite": 0.5, "satellite, at least": 0.3, "footprint guess": 0.1}


def number(text) -> float:
    m = re.match(r"\s*([0-9]+(?:\.[0-9]+)?)", str(text)) if text is not None else None
    return float(m.group(1)) if m else np.nan


def read_overture(cache: Path) -> gpd.GeoDataFrame:
    c = database()
    rows = c.execute(f"""select id gers, version, st_aswkb(geometry) wkb, height, num_floors, names.primary as name, subtype, class,
        sources[1].dataset dataset, sources[1].record_id record, sources[1].update_time updated, sources[1].confidence source_confidence
        from '{cache}/ov_building.parquet'""").df()
    geometry = shapely.from_wkb(rows.pop("wkb").map(bytes).to_numpy())
    return gpd.GeoDataFrame(rows, geometry=geometry, crs=4326).to_crs(CRS)


def read_plain(cache: Path, name: str, dataset: str) -> gpd.GeoDataFrame:
    rows = pd.read_parquet(cache / f"{name}.parquet")
    geometry = shapely.from_wkb(rows["geometry"].map(bytes).to_numpy())
    record = rows["code"] if "code" in rows else pd.Series([None] * len(rows))
    out = pd.DataFrame({"dataset": dataset, "record": record, "source_confidence": rows["confidence"].where(rows["confidence"] >= 0)})
    return gpd.GeoDataFrame(out, geometry=geometry, crs=4326).to_crs(CRS)


def clean(g: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    shapes = shapely.make_valid(g.geometry.to_numpy())
    # Keep only the areas of a repaired shape.
    kinds = shapely.get_type_id(shapes)
    mixed = np.isin(kinds, [7])
    shapes[mixed] = [shapely.union_all([p for p in shapely.get_parts(s) if shapely.get_type_id(p) in (3, 6)]) for s in shapes[mixed]]
    g = g.set_geometry(gpd.GeoSeries(shapes, index=g.index, crs=g.crs))
    kinds = shapely.get_type_id(shapes)
    return g[np.isin(kinds, [3, 6]) & (shapely.area(shapes) >= SMALLEST)].reset_index(drop=True)


def drop_duplicates(g: gpd.GeoDataFrame) -> tuple[gpd.GeoDataFrame, dict]:
    """Where two outlines cover the same building, the better source stays. Smaller overlaps are cut from the weaker one."""
    g = g.assign(rank=g["dataset"].map(RANK), area=g.area).sort_values(["rank", "area"], ascending=[True, False]).reset_index(drop=True)
    shapes = g.geometry.to_numpy().copy()
    i, j = STRtree(shapes).query(shapes, predicate="intersects")
    keep = i < j  # i outranks j
    i, j = i[keep], j[keep]
    shared = shapely.area(shapely.intersection(shapes[i], shapes[j]))
    real = shared > 0.5
    i, j, shared = i[real], j[real], shared[real]
    gone = np.zeros(len(g), bool)
    trimmed = 0
    area = g["area"].to_numpy()
    order = np.lexsort((i, j))
    for a, b, s in zip(i[order], j[order], shared[order]):
        if gone[a] or gone[b]:
            continue
        if s / min(area[a], area[b]) > 0.5:
            gone[b] = True
        else:
            shapes[b] = shapely.difference(shapes[b], shapes[a])
            trimmed += 1
    g = g.set_geometry(gpd.GeoSeries(shapes, index=g.index, crs=g.crs))
    report = {"overlappingPairs": int(len(i)), "duplicatesRemoved": int(gone.sum()), "overlapsTrimmed": trimmed}
    return clean(g[~gone]), report


def align(g: gpd.GeoDataFrame, cache: Path, block: float = 3000) -> tuple[gpd.GeoDataFrame, dict]:
    """
    Moves outlines traced from other imagery onto the same ground position as the height image, which agrees with
    OpenStreetMap to about 2 m here. Roads come from OpenStreetMap, so walls and roads must share one position.
    """
    with rasterio.open(cache / "google_height_2023_1m.tif") as f:
        built = f.read(3) >= 0.5
        transform = f.transform
    shapes = g.geometry.to_numpy().copy()
    moved = np.zeros((len(g), 2))
    report = {}

    def best(pick: np.ndarray, reach: int, step: int, around=(0, 0)) -> tuple[int, int]:
        ids = rasterize(((q, 1) for q in shapes[pick]), out_shape=built.shape, transform=transform, dtype="uint8")
        rows, cols = np.nonzero(ids[30:-30, 30:-30])
        rows, cols = rows + 30, cols + 30
        options = [(built[rows - dn, cols + de].mean(), -abs(de) - abs(dn), de, dn)
                   for de in range(around[0] - reach, around[0] + reach + 1, step) for dn in range(around[1] - reach, around[1] + reach + 1, step)]
        return max(options)[2:]

    rng = np.random.default_rng(1)
    big = g.area.to_numpy() > 60
    centre = shapely.centroid(shapes)
    cell = np.floor(shapely.get_x(centre) / block).astype(int) * 100000 + np.floor(shapely.get_y(centre) / block).astype(int)
    for source in ("Google Open Buildings", "Microsoft ML Buildings"):
        mine = (g["dataset"] == source).to_numpy()
        pool = np.flatnonzero(mine & big)
        if len(pool) < 300:
            continue
        sample = lambda q, n: rng.choice(q, min(n, len(q)), replace=False)
        rough = best(sample(pool, 5000), 10, 2)
        overall = best(sample(pool, 5000), 1, 1, rough)
        moved[mine] = overall
        local = []
        for c in np.unique(cell[pool]):
            here = pool[cell[pool] == c]
            if len(here) >= 400:
                shift = best(sample(here, 1500), 3, 1, overall)
                moved[mine & (cell == c)] = shift
                local.append(shift)
        report[source] = {"moveEastNorth": [int(v) for v in overall], "blocksMeasured": len(local),
                          "range": [[int(min(v[k] for v in local)), int(max(v[k] for v in local))] for k in (0, 1)] if local else None}
    shifted = [shapely.affinity.translate(q, *m) if m.any() else q for q, m in zip(shapes, moved)]
    g = g.set_geometry(gpd.GeoSeries(shifted, index=g.index, crs=g.crs)).assign(moved_east=moved[:, 0], moved_north=moved[:, 1])
    return g, report


def add_missing(base: gpd.GeoDataFrame, extra: gpd.GeoDataFrame, least: float) -> gpd.GeoDataFrame:
    """Outlines found by another source where the base has no building."""
    if least:
        extra = extra[extra["source_confidence"].fillna(0) >= least].reset_index(drop=True)
    tree = STRtree(base.geometry.to_numpy())
    shapes = extra.geometry.to_numpy()
    hit = np.zeros(len(extra), bool)
    hit[tree.query(shapes, predicate="intersects")[0]] = True
    return pd.concat([base, extra[~hit]], ignore_index=True)


def measured_heights(cache: Path, shapes: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The upper height and the share of the footprint seen as built, from the 2023 height image."""
    with rasterio.open(cache / "google_height_2023_1m.tif") as f:
        height, presence = f.read(2), f.read(3)
        ids = rasterize(((s, k + 1) for k, s in enumerate(shapes)), out_shape=height.shape, transform=f.transform, dtype="int32")
    inside = ids > 0
    frame = pd.DataFrame({"id": ids[inside] - 1, "h": height[inside], "p": presence[inside]})
    built = frame[frame["p"] >= 0.5]
    # The middle reading fits low buildings best. Towers read low at their edges, so they use the upper quarter.
    top = built.groupby("id")["h"].quantile([0.5, 0.75]).unstack()
    top = top[0.5].where(top[0.5] < 30, top[0.75])
    share = frame.assign(p=frame["p"] >= 0.5).groupby("id")["p"].mean()
    n = len(shapes)
    return top.reindex(range(n)).to_numpy(), share.reindex(range(n)).fillna(0).to_numpy()


def merge(cache: Path) -> tuple[gpd.GeoDataFrame, dict]:
    osm = elements(cache)
    base = clean(read_overture(cache))
    report: dict = {"overture": int(len(base))}
    base, report["alignOverture"] = align(base, cache)
    base, report["withinOverture"] = drop_duplicates(base)
    before = len(base)
    google, report["alignGoogle"] = align(clean(read_plain(cache, "google", "Google Open Buildings")), cache)
    base = add_missing(base, google, 0.75)
    report["addedFromGoogle"] = len(base) - before
    before = len(base)
    other, report["alignMicrosoft"] = align(clean(read_plain(cache, "microsoft", "Microsoft ML Buildings")), cache)
    base = add_missing(base, other, 0)
    report["addedFromMicrosoft"] = len(base) - before
    base, report["afterAdding"] = drop_duplicates(base)

    kinds = {"w": "way", "r": "relation", "n": "node"}
    tags = []
    for d, r in zip(base["dataset"], base["record"]):
        m = re.match(r"([wrn])(\d+)", str(r)) if d == "OpenStreetMap" else None
        tags.append(osm.get((kinds[m.group(1)], int(m.group(2))), {}).get("tags", {}) if m else {})
    base["osm_id"] = [f"{kinds[r[0]]}/{re.sub(r'@.*', '', r[1:])}" if d == "OpenStreetMap" and r else None for d, r in zip(base["dataset"], base["record"])]
    base["tag_height"] = [number(t.get("height")) for t in tags]
    base["tag_floors"] = [number(t.get("building:levels")) for t in tags]
    base["tag_height"] = base["tag_height"].fillna(base["height"].where(base["dataset"] == "OpenStreetMap"))
    base["tag_floors"] = base["tag_floors"].fillna(pd.to_numeric(base["num_floors"]).astype("float64"))
    base["use"] = [t.get("building") for t in tags]
    base["name"] = base["name"].where(base["name"].notna(), [t.get("name") for t in tags])

    shapes = base.geometry.to_numpy()
    base["seen_height"], base["seen_share"] = measured_heights(cache, shapes)
    guess = np.clip(3.3 * (1 + np.sqrt(shapely.area(shapes)) / 9), 3.3, 20)
    seen = (base["seen_height"] >= 2) & (base["seen_share"] >= 0.3)
    # Some height tags hold a floor count, such as an apartment block tagged 6 that is seen at 19 m.
    wrong = (base["tag_height"] <= 12) & (base["seen_share"] >= 0.5) & (base["seen_height"] > 2 * base["tag_height"])
    tall, floors = (base["tag_height"] > 1) & ~wrong, base["tag_floors"] >= 1
    report["heightTagsRejected"] = base.loc[wrong, "osm_id"].tolist()
    base["height_from"] = np.select(
        [tall, floors, seen & (base["seen_height"] >= CEILING), seen], ["tagged height", "tagged floors", "satellite, at least", "satellite"], "footprint guess",
    )
    base["height_m"] = np.select(
        [tall, floors, seen], [base["tag_height"], base["tag_floors"] * FLOOR, base["seen_height"]], guess,
    ).round(2)
    base["height_confidence"] = base["height_from"].map(CONFIDENCE)
    at = shapely.point_on_surface(shapes)
    regions = Regions(osm)
    base["region"] = regions.of(shapely.get_x(at), shapely.get_y(at))
    lonlat = gpd.GeoSeries(at, crs=CRS).to_crs(4326)
    base["lon"], base["lat"] = lonlat.x.round(7), lonlat.y.round(7)
    inside = base["lon"].between(BOX["west"], BOX["east"]) & base["lat"].between(BOX["south"], BOX["north"])
    base = base[inside].reset_index(drop=True)
    report["buildings"] = int(len(base))
    keep = ["gers", "osm_id", "dataset", "record", "updated", "source_confidence", "name", "use", "class", "height_m", "height_from", "height_confidence",
            "tag_height", "tag_floors", "seen_height", "seen_share", "moved_east", "moved_north", "region", "lon", "lat", "geometry"]
    return base[keep], report


if __name__ == "__main__":
    import json
    folder = Path(sys.argv[1])
    result, summary = merge(folder)
    result.to_parquet(folder / "buildings.parquet")
    (folder / "merge.json").write_text(json.dumps(summary, indent=2), "utf8")
    print(json.dumps(summary, indent=1))
    print(result["height_from"].value_counts().to_dict(), result["dataset"].value_counts().to_dict())
    t = result[(result["height_from"] == "tagged height") & result["tag_height"].notna() & (result["seen_share"] >= 0.3)]
    f = result[result["tag_floors"].between(1, 60) & (result["seen_share"] >= 0.3)]
    for name, truth, seen in (("height", t["tag_height"], t["seen_height"]), ("floors", f["tag_floors"] * FLOOR, f["seen_height"])):
        for low, high in ((0, 12), (12, 30), (30, 200)):
            k = truth.between(low, high, inclusive="left")
            print(name, low, high, int(k.sum()), "median error", round(float((seen - truth)[k].median()), 1), "median size of error", round(float((seen - truth)[k].abs().median()), 1))
