import json
import math

import numpy as np
import pytest

from hydcity.solids import SHAPES, clear_of_roads, footprints, pack, place, solids


def road(x0, x1, z0, z1, y=0.0):
    a, b, c, d = [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]
    return np.array([[a, b, c], [a, c, d]], float)


def test_trunks_posts_and_cars_become_simple_shapes():
    shapes, kinds = place({"bush": [[0, 0, 0, 0, 1]], "raintree": [[10, 2, 20, 0, 1.2]], "sign": [[0, 0, 0, 0, 1]], "traffic": [[5, 0, 5, 1, 1]] * 11, "slab": [[0, 0, 0, 0, 0.8], [0, 0, 0, 0, 4]]})
    assert kinds == ["raintree", "sign", "sign", *["traffic"] * 11, "slab"]
    x, foot, z, _, radius, half, length = shapes[0]
    assert (x, z) == pytest.approx((10 - 0.24, 20 - 1.704)) and length == 0
    assert radius < 0.4 and foot == pytest.approx(1.7) and foot + 2 * half == pytest.approx(2 + 3.6)
    # The two posts of a board stand across its width, after the quarter turn the game gives it.
    assert abs(shapes[1][2] - shapes[2][2]) == pytest.approx(2.4) and abs(shapes[1][0] - shapes[2][0]) < 1e-9
    assert shapes[3][4] == shapes[13][4] != shapes[4][4]


def test_objects_on_a_road_are_dropped_but_not_those_beside_or_below_it():
    shapes, _ = place({"lamp": [[0, 0, 0, 0, 1], [4.5, 0, 0, 0, 1], [4.2, 0, 0, 0, 1]], "raintree": [[0.2, 0, 1.42, 0, 1]]})
    assert clear_of_roads(shapes, road(-4, 4, -50, 50)).tolist() == [False, True, False, False]
    # A deck eight metres up: the trunk fits below it, the lamp post does not.
    assert clear_of_roads(shapes, road(-4, 4, -50, 50, 8)).tolist() == [False, True, False, True]


def test_footprint_turns_like_the_drawn_model():
    shape = np.array([[0, 0, 0, math.pi / 2, 2, 1, 0.5]])
    x0, z0, x1, z1 = footprints(shape)[0].bounds
    assert (x1 - x0, z1 - z0) == pytest.approx((1, 4))


def test_shapes_are_grouped_by_tile():
    shapes = np.array([[300, 1, 10, 0.5, 1, 1, 0], [-5, 1, 10, 0, 1, 1, 2], [9999, 0, 0, 0, 1, 1, 1]], float)
    data, counts = pack(shapes, [{"x": -1, "z": 0}, {"x": 0, "z": 0}, {"x": 1, "z": 0}], 256)
    rows = np.frombuffer(data, "<i2").reshape(-1, 7)
    assert counts == [1, 0, 1]
    assert rows.tolist() == [[25100, 200, 1000, 0, 100, 100, 200], [4400, 200, 1000, 5000, 100, 100, 0]]


def test_writing_twice_gives_the_same_map(tmp_path):
    (tmp_path / "0_0.bin").write_bytes(road(0, 10, 0, 256).astype("<f4").tobytes())
    tile = {"x": 0, "z": 0, "file": "0_0.bin", "layers": {"road": {"offset": 0, "vertices": 6}}}
    (tmp_path / "manifest.json").write_text(json.dumps({"tileSize": 256, "mapHash": "abc", "tiles": [tile], "routes": {}}))
    (tmp_path / "dress.json").write_text(json.dumps({"zones": [{"file": "dress-a.json"}]}))
    (tmp_path / "dress-a.json").write_text(json.dumps({"props": {"lamp": [[5, 0, 5, 0, 1], [50, 0, 5, 0, 1]]}}))
    first = solids(tmp_path)
    assert first["solids"]["counts"] == [1] and first["mapHash"] != "abc" and first["solids"]["baseHash"] == "abc"
    assert solids(tmp_path) == first
    assert all(len(s) == 5 for v in SHAPES.values() for s in v)
