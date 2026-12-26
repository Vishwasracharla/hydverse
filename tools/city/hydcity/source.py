"""Fetch, cache and read the pinned OpenStreetMap extract."""
from __future__ import annotations

import hashlib
import json
import urllib.parse
import urllib.request
from pathlib import Path

from pyproj import Transformer

QUERY = """[out:json][timeout:90][bbox:{south},{west},{north},{east}][date:"{date}"];
(way[highway];way[building];way[natural=water];way[leisure];way[landuse];way[man_made=bridge];
relation[type=multipolygon][building];relation[type=multipolygon][natural=water];
relation[type=multipolygon][leisure];relation[type=restriction];way[railway=subway];node[railway=station];);
out body;>;out skel qt;"""


def canonical(elements: list[dict]) -> bytes:
    """Stable bytes for a checksum, independent of server order and duplicates."""
    unique = {(e["type"], e["id"], "tags" in e): e for e in elements}
    rows = [unique[k] for k in sorted(unique)]
    return json.dumps(rows, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def load(map_dir: Path, cache: Path, *, accept_new: bool = False) -> tuple[list[dict], dict]:
    config_path = map_dir / "source.json"
    config = json.loads(config_path.read_text("utf8"))
    if cache.exists():
        elements = json.loads(cache.read_text("utf8"))
    else:
        query = QUERY.format(**config["bbox"], date=config["snapshot"])
        request = urllib.request.Request(
            config["url"],
            data=urllib.parse.urlencode({"data": query}).encode(),
            headers={"User-Agent": "osm-tile-compiler/0.1"},
        )
        with urllib.request.urlopen(request, timeout=120) as response:
            body = json.load(response)
        if body.get("remark"):
            raise RuntimeError(f"Incomplete extract: {body['remark']}")
        elements = body["elements"]
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps(elements, ensure_ascii=False), "utf8")
    digest = hashlib.sha256(canonical(elements)).hexdigest()
    if accept_new:
        config["sha256"] = digest
        config_path.write_text(json.dumps(config, indent=2, ensure_ascii=False) + "\n", "utf8")
    elif digest != config["sha256"]:
        raise RuntimeError(f"Extract checksum {digest} does not match {config['sha256']}. Review it, then run with --accept-source.")
    return elements, config


class Projection:
    """Longitude/latitude to local metres: X east, Z south."""

    def __init__(self, crs: str, lon: float, lat: float):
        self._to = Transformer.from_crs(4326, crs, always_xy=True)
        self._from = Transformer.from_crs(crs, 4326, always_xy=True)
        self.east, self.north = self._to.transform(lon, lat)

    def local(self, lon: float, lat: float) -> tuple[float, float]:
        e, n = self._to.transform(lon, lat)
        return e - self.east, self.north - n

    def lonlat(self, x: float, z: float) -> tuple[float, float]:
        return self._from.transform(x + self.east, self.north - z)
