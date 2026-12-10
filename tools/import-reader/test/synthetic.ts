// Small, made-up booklet-reader outputs for tests. Original data: no real session, set or part list.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Matrix = number[];

export const I16: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** A quarter turn about -Y with a translation, row-major, translation in the last column. */
export const TURNED: Matrix = [0, 0, 1, 10, 0, 1, 0, -24, -1, 0, 0, 50, 0, 0, 0, 1];

export function at(x: number, y: number, z: number): Matrix {
  return [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1];
}

const step = (id: string, number: number, page: number, context: string, items: [string, number][]) => ({
  step_id: id,
  number,
  booklet: Number(id.slice(1, id.indexOf("p"))),
  page,
  bbox: [0, 0, 1, 1],
  context,
  items: items.map(([item_id, qty]) => ({ item_id, qty })),
});

/**
 * Booklet 1: model b1m1 has main steps 1 and 2; step 2 owns two sub-assemblies (sub-steps
 * 1, 2, then 1 again on the next page), attached on screens "b1p3s2" and "b1p3s2#1"; then main step 3.
 * Model b1m2 starts where main numbering restarts. Booklet 2: model b2m1, never built.
 */
export const layout = {
  run: { stage: "layout" },
  pages: [
    { booklet: 1, page: 1, page_type: "cover", steps: [] },
    { booklet: 1, page: 2, page_type: "steps", steps: [step("b1p2s1", 1, 2, "main", [["b1p2s1c0i0", 2]])] },
    {
      booklet: 1,
      page: 3,
      page_type: "steps",
      steps: [
        step("b1p3s2", 2, 3, "main", [["b1p3s2c0i0", 1]]),
        step("b1p3s1.5", 1, 3, "subassembly", [["b1p3s1.5c0i0", 1]]),
        step("b1p3s2.5", 2, 3, "subassembly", []),
      ],
    },
    { booklet: 1, page: 4, page_type: "steps", steps: [step("b1p4s1.5", 1, 4, "subassembly", [["b1p4s1.5c0i0", 1]])] },
    { booklet: 1, page: 5, page_type: "steps", steps: [step("b1p5s3", 3, 5, "main", [["b1p5s3c0i0", 1]])] },
    { booklet: 1, page: 6, page_type: "steps", steps: [step("b1p6s1", 1, 6, "main", [["b1p6s1c0i0", 3]])] },
    {
      booklet: 2,
      page: 2,
      page_type: "steps",
      steps: [
        step("b2p2s1", 1, 2, "main", [
          ["b2p2s1c0i0", 1],
          ["b2p2s1c0i1", 1],
        ]),
      ],
    },
  ],
};

export const inventory = {
  run: { stage: "inventory" },
  total_qty: 0,
  lines: [
    { element_id: "e-brick", qty: 9, ldraw_part: "3001", ldraw_color: 4 },
    { element_id: "e-plate", qty: 9, ldraw_part: "3023", ldraw_color: 15 },
    { element_id: "e-tile", qty: 9, ldraw_part: "3069b", ldraw_color: 0 },
    { element_id: "e-slope", qty: 9, ldraw_part: "3040b", ldraw_color: 71 },
    { element_id: "e-wheel", qty: 4, ldraw_part: "S\\Wheel01.DAT", ldraw_color: 0 },
  ],
};

export const callouts = {
  run: { stage: "callouts" },
  items: [
    { item_id: "b1p2s1c0i0", assigned: "e-brick" },
    { item_id: "b1p3s2c0i0", assigned: "e-plate" },
    { item_id: "b1p3s1.5c0i0", assigned: "e-tile" },
    { item_id: "b1p4s1.5c0i0", assigned: "e-tile" },
    { item_id: "b1p5s3c0i0", assigned: null },
    { item_id: "b1p6s1c0i0", assigned: "e-slope" },
    { item_id: "b2p2s1c0i0", assigned: "e-brick" },
    { item_id: "b2p2s1c0i1", assigned: "e-wheel" },
  ],
};

type Row = [string, number, Matrix];

export function placement(stepId: string, key: string, parts: Row[], extra: Record<string, unknown> = {}) {
  const [first] = parts;
  return {
    step: stepId,
    key,
    part: first === undefined ? "3001" : first[0],
    colour: first === undefined ? 4 : first[1],
    parts,
    aside: false,
    n_cands: 1,
    taps: 0,
    moves: 0,
    free: false,
    ...extra,
  };
}

/** A finished b1m1: both bricks, the plate, two sub-assemblies attached, and the unidentified item swapped. */
export function finishedB1m1(session = "b1m1-session-2026-01-02T10-00-00-000Z") {
  return {
    session,
    set: "60000",
    model: "b1m1",
    host: "test",
    demo: false,
    placements: [
      placement("b1p2s1", "b1p2s1c0i0", [["3001", 4, I16]]),
      placement("b1p2s1", "b1p2s1c0i0", [["3001", 4, at(40, 0, 0)]]),
      placement("b1p3s2", "b1p3s2c0i0", [["3023", 15, TURNED]]),
      placement("b1p3s1.5", "b1p3s1.5c0i0", [["3069b", 0, I16]]),
      placement("b1p3s2", "sub:b1p3s2#0", [["3069b", 0, at(0, -8, 0)]], { part: "sub-assembly", colour: null }),
      placement("b1p4s1.5", "b1p4s1.5c0i0", [["3069b", 0, I16]]),
      placement("b1p3s2#1", "sub:b1p3s2#1", [["3069b", 0, at(20, -8, 0)]], { part: "sub-assembly", colour: null }),
      placement("b1p5s3", "b1p5s3c0i0", [["3040b", 71, at(0, -32, 0)]], { part: "3040b", colour: 71 }),
    ],
    swaps: { b1p5s3c0i0: { from: null, to: ["e-slope"] } },
  };
}

/** Writes a fake booklet-reader checkout (data/ only) holding the set "60000". */
export function writeReader(root: string, sessions: Record<string, unknown>): void {
  const run = join(root, "data", "runs", "60000");
  mkdirSync(join(run, "proto"), { recursive: true });
  writeFileSync(join(run, "layout.json"), JSON.stringify(layout));
  writeFileSync(join(run, "inventory.json"), JSON.stringify(inventory));
  writeFileSync(join(run, "callouts.json"), JSON.stringify(callouts));
  for (const [file, body] of Object.entries(sessions)) writeFileSync(join(run, "proto", file), JSON.stringify(body));
}
