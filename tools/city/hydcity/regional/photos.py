"""Lists geotagged photos on Wikimedia Commons with their licence, for use as references. Pictures are not downloaded here."""
from __future__ import annotations

import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np

from .area import BOX
from .fetch import AGENT

API = "https://commons.wikimedia.org/w/api.php"


def ask(**query) -> dict:
    url = f"{API}?{urllib.parse.urlencode({'action': 'query', 'format': 'json', **query})}"
    for wait in (5, 20, 60, 120):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=40) as r:
                body = json.load(r)
            if "error" not in body:
                return body
        except urllib.error.HTTPError as error:
            if error.code not in (429, 503):
                raise
        time.sleep(wait)
    raise RuntimeError("Wikimedia Commons is busy. Try again later.")


def run(out: Path) -> None:
    found: dict[int, dict] = {}
    full = []
    for lat in np.arange(BOX["south"] + 0.011, BOX["north"], 0.024):
        for lon in np.arange(BOX["west"] + 0.011, BOX["east"], 0.025):
            hits = ask(list="geosearch", gscoord=f"{lat:.5f}|{lon:.5f}", gsradius=1950, gsnamespace=6, gslimit=500)["query"]["geosearch"]
            if len(hits) == 500:
                full.append([round(float(lat), 4), round(float(lon), 4)])
            for h in hits:
                if BOX["south"] <= h["lat"] <= BOX["north"] and BOX["west"] <= h["lon"] <= BOX["east"]:
                    found[h["pageid"]] = {"title": h["title"], "lat": h["lat"], "lon": h["lon"]}
            time.sleep(1.5)
    ids = list(found)
    for k in range(0, len(ids), 50):
        pages = ask(prop="imageinfo", pageids="|".join(map(str, ids[k:k + 50])), iiprop="extmetadata|timestamp", iiextmetadatafilter="LicenseShortName|Artist|DateTimeOriginal")["query"]["pages"]
        for ident, page in pages.items():
            meta = (page.get("imageinfo") or [{}])[0].get("extmetadata", {})
            plain = lambda key: re.sub(r"<[^>]+>", "", meta.get(key, {}).get("value", "")).strip()[:120]
            found[int(ident)] |= {"licence": plain("LicenseShortName"), "author": plain("Artist"), "taken": plain("DateTimeOriginal")[:19]}
        time.sleep(1.5)
    out.write_text(json.dumps({"files": list(found.values()), "searchesAtLimit": full}, ensure_ascii=False, indent=0), "utf8")
    print(len(found), "photos", full)


if __name__ == "__main__":
    run(Path(sys.argv[1]))
