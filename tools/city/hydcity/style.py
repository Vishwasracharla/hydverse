"""Chooses what kind of building stands on an outline, and its wall colour.

A tag in the source always wins. Otherwise the choice follows the mapped land use, the street in front, the size and the height,
with a repeatable random number for variety. Such choices are estimates.
"""
from __future__ import annotations

import json
import random
from pathlib import Path

STYLES = json.loads((Path(__file__).resolve().parents[3] / "apps/web/src/visual/styles.json").read_text("utf8"))
BUSY = {"trunk", "primary", "secondary", "tertiary", "trunk_link", "primary_link", "secondary_link", "tertiary_link"}


def tagged(tags: dict, area: float, height: float) -> str | None:
    """The kind the source records, if any."""
    b, text = tags.get("building", "yes"), " ".join(tags.get(k, "") for k in ("name", "amenity", "shop", "office", "tourism", "leisure")).lower()
    says = lambda *w: any(x in text for x in w)
    if b == "construction" or tags.get("construction"):
        return "construction"
    if b == "hospital" or says("hospital", "clinic"):
        return "hospital"
    if b in ("mosque", "temple", "church") or says("place_of_worship"):
        return "worship"
    if b in ("school", "kindergarten", "university", "college") or says("school", "college", "university", "library"):
        return "school"
    if b in ("parking", "garages") or says("parking"):
        return "parking"
    if says("fuel"):
        return "fuel"
    if b in ("government_office", "public", "civic") or says("police", "municipal", "townhall", "post_office"):
        return "government"
    if b in ("warehouse", "industrial", "sports_centre", "stadium") or says("sports_centre"):
        return "warehouse"
    if b == "hotel" or says("hotel", "guest_house"):
        return "hotel"
    if says("cafe"):
        return "cafe"
    if says("restaurant", "fast_food", "food_court", "pub"):
        return "restaurant"
    if says("mall", "furniture", "department_store") or b in ("retail", "supermarket"):
        return "shopping" if area > 300 else "shop"
    if b == "office" or tags.get("office") or says("raheja", "tower", "tech", "company", "office", "corporate"):
        return "tower" if height > 45 else "campus" if area > 3500 and height < 25 else "office"
    if b in ("apartments", "dormitory") or says("hostel"):
        return "highrise" if height > 36 else "luxury" if height > 27 else "apartment"
    if b in ("house", "detached", "bungalow"):
        return "duplex" if area > 220 else "house"
    if b == "residential":
        return "highrise" if height > 36 else "house" if area < 260 and height < 11 else "apartment"
    if b == "commercial":
        return "tower" if height > 45 else "office" if height > 14 else "shopping" if area > 400 else "mixed"
    if b in ("roof", "garage", "shed", "kiosk", "hut", "canteen"):
        return "shop"
    return None


def classify(source: str, tags: dict, area: float, height: float, land: str | None, road: str | None, reach: float) -> dict:
    """land is the mapped land use, road the class of the nearest road and reach the distance to it."""
    seeded = random.Random(source + "kind")
    roll, known = seeded.random(), tagged(tags, area, height)
    kind = known
    front = road in BUSY and reach < 26
    if not kind:
        if land == "construction":
            kind = "construction" if roll < 0.5 else "apartment"
        elif land == "industrial":
            kind = "warehouse" if area > 250 else "shop"
        elif land in ("education", "religious") and area > 200:
            kind = "school" if land == "education" else "worship"
        elif land in ("commercial", "retail"):
            kind = ("tower" if height > 45 else "office") if height > 18 or area > 900 and roll < 0.7 else "campus" if area > 2500 else "mixed" if front or roll < 0.4 else "office" if area > 250 else "shop" if front else "house"
        elif height > 36:
            kind = "highrise" if land == "residential" or roll < 0.72 else "tower"
        elif height > 24:
            kind = "luxury" if roll < 0.55 else "highrise" if roll < 0.75 else "office" if front else "apartment"
        elif area < 70:
            kind = "shop" if front and roll < 0.85 or roll < 0.12 else "house"
        elif area < 260:
            if front and roll < 0.62:
                kind = "mixed" if height > 6.5 else "restaurant" if roll < 0.08 else "cafe" if roll < 0.14 else "shop"
            else:
                kind = "apartment" if height > 10 else "house" if roll < 0.7 else "duplex" if roll < 0.86 else "traditional"
        elif area < 800:
            kind = "mixed" if front and roll < 0.6 else "duplex" if height < 9 and roll < 0.5 else "apartment"
        else:
            kind = "office" if front and roll < 0.4 else "shopping" if front and roll < 0.6 else "warehouse" if height < 8 and roll > 0.75 else "apartment"
    return {"kind": kind, "tagged": bool(known), "seed": seeded.randrange(1 << 30)}


def dice(seed: int):
    """The same small random numbers the game uses, so both pick the same colour."""
    s = seed % 2147483646 + 1

    def roll() -> float:
        nonlocal s
        s = s * 16807 % 2147483647
        return s / 2147483647
    return roll


def wall_colour(look: dict) -> tuple[int, int, int]:
    """Must match addBuilding in apps/web/src/visual/buildings.ts."""
    roll, walls = dice(look["seed"]), STYLES[look["kind"]]["walls"]
    hexed = walls[int(roll() * len(walls))]
    hexed = look.get("wall", hexed)
    k = 0.86 + roll() * 0.16
    return tuple(min(255, round(255 * k * (int(hexed[i:i + 2], 16) / 255) ** 2.2)) for i in (1, 3, 5))  # Light, not screen values
