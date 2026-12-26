"""The study area and its neighbourhoods."""
from __future__ import annotations

import gzip
import json
from pathlib import Path

import numpy as np
from pyproj import Transformer
from shapely import points
from scipy.spatial import cKDTree

BOX = {"south": 17.375, "west": 78.315, "north": 17.485, "east": 78.46}
CRS = "EPSG:32644"
OVERTURE = "2026-12-16.0"
to_utm = Transformer.from_crs(4326, CRS, always_xy=True)

TARGETS = [
    "Gachibowli", "Madhapur", "HITEC City", "Financial District", "Nanakramguda", "Kokapet", "Jubilee Hills",
    "Banjara Hills", "Raidurg", "Kondapur", "Khajaguda", "Manikonda", "Narsingi",
]
# Not mapped as named suburbs, so these use a named feature in the same extract.
REACH = 2500


def elements(cache: Path) -> dict[tuple[str, int], dict]:
    seen: dict[tuple[str, int], dict] = {}
    for part in "abc":
        with gzip.open(cache / f"osm_{part}.json.gz", "rt", encoding="utf8") as f:
            for e in json.load(f)["elements"]:
                key = (e["type"], e["id"])
                if key not in seen or "tags" in e:
                    seen[key] = e
    return seen


class Regions:
    """Assigns a point to the nearest named place. OpenStreetMap has no boundaries for these neighbourhoods."""

    def __init__(self, osm: dict):
        places: dict[str, tuple[float, float]] = {}
        for e in osm.values():
            t = e.get("tags", {})
            if e["type"] == "node" and t.get("place") in ("suburb", "quarter", "village", "town"):
                places[t["name"]] = (e["lon"], e["lat"])
        self.stand_ins = {}
        for want, words in (("Raidurg", ("raidurg", "rai durg")), ("Nanakramguda", ("nanakramguda", "nanakram guda"))):
            if want in places:
                continue
            found = [
                e for e in osm.values()
                if e["type"] == "node" and any(w in e.get("tags", {}).get("name", "").lower() for w in words)
                and (e["tags"].get("place") or e["tags"].get("railway") == "station" or e["tags"].get("highway") == "bus_stop")
            ]
            found.sort(key=lambda e: (not e["tags"].get("place"), e["tags"].get("railway") != "station", e["id"]))
            if found:
                e = found[0]
                places[want] = (e["lon"], e["lat"])
                self.stand_ins[want] = f"node/{e['id']} ({e['tags']['name']})"
        self.names = list(places)
        self.at = np.array([to_utm.transform(*places[n]) for n in self.names])
        self.tree = cKDTree(self.at)

    def of(self, e, n) -> np.ndarray:
        d, i = self.tree.query(np.column_stack([e, n]))
        return np.where(d <= REACH, np.array(self.names, dtype=object)[i], None)
