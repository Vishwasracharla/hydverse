"""Top-down picture of the compiled map with raw source centrelines on top."""
from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection, PolyCollection

COLORS = {"ground": "#dcd8c4", "park": "#b5cf9c", "road": "#8d9196", "water": "#8fbcd4", "building": "#c9a98c", "deck": "#e08b3a"}


def draw(ctx: dict, path: Path, window=None) -> None:
    fig, ax = plt.subplots(figsize=(18, 11.5))
    for layer, color in COLORS.items():
        tris = [t for l in ctx["tiles"].layers.values() for part in l.get(layer, []) for t in part[0]]
        ax.add_collection(PolyCollection([t[:, [0, 2]] for t in tris], facecolor=color, edgecolor=color, linewidth=0.1))
    raw = [[ctx["nodes"][n] for n in w["nodes"] if n in ctx["nodes"]] for w in ctx["ways"].values() if "highway" in w.get("tags", {})]
    ax.add_collection(LineCollection(raw, colors="#1b1b1b", linewidths=0.35))
    loop = ctx["routes"].get("loop")
    if loop:
        ax.plot([p[0] for p in loop], [p[2] for p in loop], color="#c0143c", lw=1.4, label="Bridge loop route")
        ax.legend(loc="lower left")
    for p in ctx["pylons"]:
        ax.plot(p["x"], p["z"], "k^", ms=7)
    x0, z0, x1, z1 = window or ctx["region"].bounds
    ax.set_xlim(x0, x1)
    ax.set_ylim(z1, z0)
    ax.set_aspect("equal")
    ax.set_title("Compiled map with OpenStreetMap centrelines in black. © OpenStreetMap contributors. Metres east and south of origin.")
    path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(path, dpi=90, bbox_inches="tight")
    plt.close(fig)
