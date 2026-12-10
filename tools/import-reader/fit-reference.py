"""The booklet reader's placements (reader/place.py) for small cases on generic LDraw parts, as the reference
core's Fitter is tested against (tests/fixtures/fit, packages/parts/test/local-fit.test.ts).

Runs the reader read-only: no bytecode and none of its disk caches are written.

    ../booklet-reader/.venv/bin/python -I -B tools/import-reader/fit-reference.py ../booklet-reader out.json

The committed fixture is this output with numbers rounded to 4 decimals and an "about" line."""
import json
import sys
import time

sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])

import numpy as np  # noqa: E402

import reader.place as place  # noqa: E402
from reader.ldraw import parse, shadow  # noqa: E402

_lc, _lm = shadow.load_connectors, parse.load_part_mesh
place.load_connectors = lambda n: _lc(n, use_disk_cache=False)
place.load_part_mesh = lambda n: _lm(n, use_disk_cache=False)

I = np.eye(4)


def unit(*parts):
    return place.Unit([(n, c, np.asarray(m, float)) for n, c, m in parts])


def rows(cands):
    return [[np.round(m, 6).ravel().tolist(), int(n), np.round(np.asarray(a, float), 6).tolist()] for m, n, a in cands]


def tr(x, y, z, r=None):
    m = np.eye(4)
    if r is not None:
        m[:3, :3] = r
    m[:3, 3] = (x, y, z)
    return m


CASES = []
# (name, model parts, unit parts, kind)
brick = [("3001", 4, I)]
for u in ("3001", "3003", "3023", "3062b", "3069b", "4085c", "2540", "87994", "3794b", "60478", "3937", "4070"):
    CASES.append((f"{u} on 3001", brick, [(u, 1, I)], "candidates"))
stack = [("3020", 2, I), ("3001", 4, tr(0, -8, 0))]
for u in ("3004", "3023", "3062b"):
    CASES.append((f"{u} on 3020+3001", stack, [(u, 1, I)], "candidates"))
CASES.append(("2780 in 6541", [("6541", 4, I)], [("2780", 0, I)], "candidates"))
CASES.append(("2780 in 3700", [("3700", 4, I)], [("2780", 0, I)], "candidates"))
CASES.append(("3705 in 6541", [("6541", 4, I)], [("3705", 0, I)], "candidates"))
CASES.append(("4085c on 2540", [("2540", 4, I)], [("4085c", 1, I)], "candidates"))
CASES.append(("44302a on 44301a", [("44301a", 4, I)], [("44302a", 1, I)], "candidates"))
CASES.append(("87697 on 6014b", [("6014b", 4, I)], [("87697", 0, I)], "candidates"))
CASES.append(("3001 on 3001+3004 unit", brick, [("3004", 1, I), ("3004", 1, tr(0, -24, 0))], "candidates"))
CASES.append(("adjacent 3001 by 3001", brick, [("3001", 1, I)], "adjacent"))
CASES.append(("adjacent 3004 by 3001", brick, [("3004", 1, I)], "adjacent"))
for u in ("3001", "3062b", "4085c", "3040b"):
    CASES.append((f"first {u}", [], [(u, 1, I)], "first"))

# A model grown one part at a time, as the reader's own incremental test grows it: each step asks every unit, then
# adds the (step * 7)-th candidate of the next one.
units = ["3001", "4085c", "2540", "87994", "3023", "3062b"]
grown = [("3001", 1, I)]
for step in range(7):
    for u in units:
        CASES.append((f"grown step {step}: {u}", list(grown), [(u, 4, I)], "candidates"))
    nxt = place.Unit([(units[step % len(units)], 4, I)])
    cands = place.candidates(place.Unit(list(grown)), nxt)
    m = cands[(step * 7) % len(cands)][0]
    grown = grown + nxt.transformed(m).parts

out = []
for name, model, parts, kind in CASES:
    t = time.time()
    m, u = unit(*model), unit(*parts)
    if kind == "candidates":
        r = rows(place.candidates(m, u))
    elif kind == "adjacent":
        r = rows(place.adjacent_candidates(m, u))
    else:
        r = [[np.round(x, 6).ravel().tolist(), 0, [0, 0, 0]] for x in place.first_part_poses(u)]
    out.append({"name": name, "kind": kind,
                "model": [[n, c, np.asarray(x, float).ravel().tolist()] for n, c, x in model],
                "unit": [[n, c, np.asarray(x, float).ravel().tolist()] for n, c, x in parts],
                "candidates": r})
    print(f"{name}: {len(r)} in {time.time() - t:.1f}s", flush=True)
json.dump({"cases": out}, open(sys.argv[2], "w"))
