import { describe, expect, it } from "vitest";
import {
  BUILD_COLOURS,
  type BuildCommand,
  type BuildEvent,
  type BuildState,
  buildModel,
  clustersOf,
  emptyAssembly,
  type FitPart,
  groupAt,
  LOOSE_BIN,
  Store,
  type Transform,
  transformOfPose,
} from "../src/index.ts";
import { fitter, I, part } from "./fit-shapes.ts";

const AT = "2026-10-28T10:00:00Z";
const at = (x: number, y: number, z: number): Transform => [x, y, z, ...I];

function session(): Store<BuildState, BuildCommand, BuildEvent> {
  return new Store(buildModel(fitter(), emptyAssembly("free-test", "Test build")));
}

function must(store: Store<BuildState, BuildCommand, BuildEvent>, command: BuildCommand): void {
  const result = store.propose(command, AT);
  if (!result.ok) throw new Error(result.reason);
}

describe("building a model", () => {
  // On the mat: a 1x1 brick's anti-stud, 24 LDU below its top, sits on a stud of the mat (odd multiples of 10 LDU).
  const ON_MAT = -24;

  it("puts the first part on the mat's studs, not between them, above them or into the mat", () => {
    const store = session();
    for (const transform of [at(0, ON_MAT, 0), at(10, ON_MAT, 0), at(10, -40, 10), at(10, 0, 10)]) {
      expect(store.propose({ kind: "add-part", ldraw: "brick", colour: 4, transform }, AT).ok).toBe(false);
    }
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: at(50, ON_MAT, -30) });
    // A 1x2 brick's studs are 10 LDU either side of its middle, so its middle is on an even multiple of 10 along it.
    expect(store.propose({ kind: "add-part", ldraw: "brick2", colour: 1, transform: at(10, ON_MAT, 70) }, AT).ok).toBe(
      false,
    );
    must(store, { kind: "add-part", ldraw: "brick2", colour: 1, transform: at(20, ON_MAT, 70) });
  });

  it("puts a part beside the model on the mat, and the next only where it joins the model or the mat", () => {
    const store = session();
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: at(30, ON_MAT, 10) });
    // Beside it on the mat, and on its stud: a plate's anti-stud 8 LDU up.
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: at(50, ON_MAT, 10) });
    must(store, { kind: "add-part", ldraw: "plate", colour: 1, transform: at(30, ON_MAT - 8, 10) });
    expect(store.state.assembly.parts.map((p) => [p.id, p.ldraw])).toEqual([
      ["p0", "brick"],
      ["p1", "brick"],
      ["p2", "plate"],
    ]);
    // Floating, off the stud, through the plate, or where the first brick already is: refused.
    for (const [ldraw, transform] of [
      ["plate", at(30, -60, 10)],
      ["plate", at(35, ON_MAT - 8, 10)],
      ["plate", at(30, ON_MAT - 4, 10)],
      ["brick", at(30, ON_MAT, 10)],
    ] as const) {
      expect(store.propose({ kind: "add-part", ldraw, colour: 1, transform }, AT).ok).toBe(false);
    }
    expect(store.state.assembly.parts).toHaveLength(3);
  });

  it("never puts a part into the mat: one joined under the model lifts the model to stand on it", () => {
    const store = session();
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: at(10, ON_MAT, 10) });
    // Under the mat, joined to nothing: refused.
    expect(store.propose({ kind: "add-part", ldraw: "plate", colour: 1, transform: at(90, 0, 10) }, AT).ok).toBe(false);
    // Under the brick, on its anti-stud: it goes on, and the brick goes up a plate to stand on it.
    must(store, { kind: "add-part", ldraw: "plate", colour: 1, transform: at(10, 0, 10) });
    expect(store.state.assembly.parts.map((p) => [p.ldraw, p.transform[1]])).toEqual([
      ["brick", ON_MAT - 8],
      ["plate", -8],
    ]);
    expect(store.state.assembly.connections).toEqual([{ a: "p0", b: "p1", kind: "stud" }]);
  });

  it("rests a part with no way onto studs on top of the mat's studs, anywhere, but not in them or above them", () => {
    const store = session();
    // The base is 8 LDU tall: resting on the stud tops (4 LDU up), its top is 12 up.
    for (const transform of [at(3, -8, 7), at(3, -20, 7)]) {
      expect(store.propose({ kind: "add-part", ldraw: "base", colour: 4, transform }, AT).ok).toBe(false);
    }
    must(store, { kind: "add-part", ldraw: "base", colour: 4, transform: at(3, -12, 7) });
    // Not through it, and parts go on it as on any part.
    expect(store.propose({ kind: "add-part", ldraw: "base", colour: 4, transform: at(13, -12, 7) }, AT).ok).toBe(false);
    must(store, { kind: "add-part", ldraw: "plate", colour: 1, transform: at(13, -20, 17) });
  });

  it("rests a part turned a way it can't go onto the studs on their tops, as a brick laid on its side", () => {
    const store = session();
    // On its side (turned a quarter about z): its 24 LDU height lies along x, its middle 10 LDU up from its side.
    const side: Transform = [12, -14, 10, 0, -1, 0, 1, 0, 0, 0, 0, 1];
    for (const y of [-10, -20, 0]) {
      expect(
        store.propose(
          {
            kind: "add-part",
            ldraw: "brick",
            colour: 4,
            transform: [12, y, 10, ...side.slice(3)] as unknown as Transform,
          },
          AT,
        ).ok,
      ).toBe(false);
    }
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: side });
    expect(Math.max(...store.state.assembly.parts.map((p) => p.transform[1]))).toBe(-14);
    // Upright it goes on the studs, not on their tops.
    expect(store.propose({ kind: "add-part", ldraw: "brick", colour: 4, transform: at(90, -28, 90) }, AT).ok).toBe(
      false,
    );
  });

  it("lifts the model onto the studs' tops when what goes underneath would stand across them", () => {
    const store = session();
    must(store, { kind: "add-part", ldraw: "base1", colour: 4, transform: at(3, -12, 7) });
    // A plate on its middle anti-stud, under it: off the grid, so the model goes up to stand it on the studs' tops.
    must(store, { kind: "add-part", ldraw: "plate", colour: 1, transform: at(3, -4, 7) });
    expect(store.state.assembly.parts.map((p) => [p.ldraw, p.transform[1]])).toEqual([
      ["base1", -20],
      ["plate", -12],
    ]);
  });

  it("records what each new part is joined to", () => {
    const store = session();
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: at(10, ON_MAT, 10) });
    must(store, { kind: "add-part", ldraw: "plate", colour: 1, transform: at(10, ON_MAT - 8, 10) });
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: at(10, 0, 10) });
    expect(store.state.assembly.connections).toEqual([
      { a: "p0", b: "p1", kind: "stud" },
      { a: "p0", b: "p2", kind: "stud" },
    ]);
  });

  it("removes a part and its connections, and never gives its ID out again", () => {
    const store = session();
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: at(10, ON_MAT, 10) });
    must(store, { kind: "add-part", ldraw: "plate", colour: 1, transform: at(10, ON_MAT - 8, 10) });
    must(store, { kind: "remove-part", part: "p1" });
    expect(store.state.assembly.connections).toEqual([]);
    must(store, { kind: "add-part", ldraw: "plate", colour: 2, transform: at(10, ON_MAT - 8, 10) });
    expect(store.state.assembly.parts.map((p) => p.id)).toEqual(["p0", "p2"]);
  });

  it("picks a placed part up and puts it down elsewhere, turned, as one change that keeps its ID", () => {
    const store = session();
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: at(10, ON_MAT, 10) });
    must(store, { kind: "add-part", ldraw: "brick2", colour: 1, transform: at(20, ON_MAT, 70) });
    const quarter: Transform = [70, ON_MAT, 40, 0, 0, 1, 0, 1, 0, -1, 0, 0];
    const result = store.propose({ kind: "move-part", part: "p1", transform: quarter }, AT);
    expect(result.ok && result.events.map((e) => e.type)).toEqual(["build.part-moved"]);
    expect(store.state.assembly.parts.map((p) => [p.id, p.transform])).toEqual([
      ["p0", at(10, ON_MAT, 10)],
      ["p1", quarter],
    ]);
    // Onto the brick's stud now: it joins it there, and its new join is recorded.
    must(store, { kind: "move-part", part: "p1", transform: at(20, ON_MAT - 24, 10) });
    expect(store.state.assembly.connections).toEqual([{ a: "p0", b: "p1", kind: "stud" }]);
    // Back on the mat: the join goes.
    must(store, { kind: "move-part", part: "p1", transform: at(20, ON_MAT, 70) });
    expect(store.state.assembly.connections).toEqual([]);
  });

  it("puts a moved part down only where a new one could go, and never under the model", () => {
    const store = session();
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: at(10, ON_MAT, 10) });
    must(store, { kind: "add-part", ldraw: "plate", colour: 1, transform: at(90, ON_MAT + 16, 10) });
    for (const transform of [at(15, ON_MAT, 10), at(10, ON_MAT, 10), at(10, -60, 10), at(10, 0, 10)]) {
      expect(store.propose({ kind: "move-part", part: "p1", transform }, AT).ok).toBe(false);
    }
    expect(store.propose({ kind: "move-part", part: "p7", transform: at(50, ON_MAT, 10) }, AT).ok).toBe(false);
    expect(store.state.assembly.parts[1]?.transform).toEqual(at(90, ON_MAT + 16, 10));
  });

  it("won't pick up a part another stands on, until that one is moved off", () => {
    const store = session();
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: at(10, ON_MAT, 10) });
    must(store, { kind: "add-part", ldraw: "brick", colour: 1, transform: at(10, ON_MAT - 24, 10) });
    const refused = store.propose({ kind: "move-part", part: "p0", transform: at(90, ON_MAT, 90) }, AT);
    expect(!refused.ok && refused.reason).toMatch(/stands on it/);
    must(store, { kind: "move-part", part: "p1", transform: at(50, ON_MAT, 50) });
    must(store, { kind: "move-part", part: "p0", transform: at(90, ON_MAT, 90) });
  });

  it("lets a part go from under another that something else still holds up", () => {
    const store = session();
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: at(10, ON_MAT, 10) });
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: at(30, ON_MAT, 10) });
    must(store, { kind: "add-part", ldraw: "brick2", colour: 1, transform: at(20, ON_MAT - 24, 10) });
    must(store, { kind: "move-part", part: "p0", transform: at(90, ON_MAT, 90) });
    expect(store.state.assembly.connections).toEqual([{ a: "p1", b: "p2", kind: "stud" }]);
  });

  it("recolours and renames, and refuses what makes no sense", () => {
    const store = session();
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: at(10, ON_MAT, 10) });
    must(store, { kind: "recolour", part: "p0", colour: 14 });
    must(store, { kind: "rename", name: "  My tower " });
    expect(store.state.assembly.parts[0]?.colour).toBe(14);
    expect(store.state.assembly.name).toBe("My tower");
    const refused: BuildCommand[] = [
      { kind: "add-part", ldraw: "nothing", colour: 4, transform: at(0, -24, 0) },
      { kind: "add-part", ldraw: "plate", colour: -3, transform: at(0, -8, 0) },
      { kind: "remove-part", part: "p9" },
      { kind: "recolour", part: "p9", colour: 1 },
      { kind: "rename", name: " " },
    ];
    for (const command of refused) expect(store.propose(command, AT).ok).toBe(false);
  });

  it("judges a placement on the parts near it as the whole model would", () => {
    // A row of 1x2 bricks, each on the two below, so many places to go and many far away.
    const f = fitter();
    const model: FitPart[] = [];
    for (let i = 0; i < 6; i++) model.push(part("brick2", -24 * i));
    model.push({ ...part("brick2", 0), pose: { r: I, t: [40, 0, 0] } });
    const unit = [part("brick")];
    const candidates = f.candidates(model, unit);
    expect(candidates.length).toBeGreaterThan(6);
    for (const c of candidates) {
      const placed = { ...unit[0], ldraw: "brick", colour: 4, pose: c.pose };
      expect(f.fits(model, placed)).toBe(c.joins > 0);
    }
    expect(f.fits(model, { ...part("brick"), pose: { r: I, t: [200, 0, 0] } })).toBe(false);
    expect(transformOfPose(candidates[0]?.pose ?? { r: I, t: [0, 0, 0] })).toHaveLength(12);
  });
});

describe("the loose bin", () => {
  it("offers each part once, in current LDraw names, with colours to build in", () => {
    const ids = LOOSE_BIN.flatMap((g) => g.parts.map((p) => p.ldraw));
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[0-9a-z]+$/);
    expect(new Set(BUILD_COLOURS).size).toBe(BUILD_COLOURS.length);
  });
});

describe("a part set in place, as a booklet sometimes has it", () => {
  const ON_MAT = -24;
  it("goes on loose only where it touches the model, through nothing, and never on its own", () => {
    const store = new Store(buildModel(fitter(), emptyAssembly("free-test", "Test build")));
    const propose = (transform: Transform, loose?: boolean) =>
      store.propose({ kind: "add-part", ldraw: "brick", colour: 4, transform, ...(loose ? { loose } : {}) }, AT);
    expect(propose(at(30, ON_MAT, 10)).ok).toBe(true);
    // Beside it, a brick up in the air: it joins nothing, so it goes on only set in place (loose).
    expect(propose(at(50, ON_MAT - 24, 10)).ok).toBe(false);
    expect(propose(at(70, ON_MAT - 24, 10), true)).toEqual({ ok: false, reason: "it doesn't touch the model there" });
    expect(propose(at(30, ON_MAT - 12, 10), true).ok).toBe(false);
    expect(propose(at(50, ON_MAT - 24, 10), true).ok).toBe(true);
    expect(store.state.assembly.parts).toHaveLength(2);
    expect(store.state.assembly.connections).toEqual([]);
  });
});

describe("a piece built apart, put on whole", () => {
  const ON_MAT = -24;
  const by = (x: number, y: number, z: number, r: readonly number[] = I): Transform =>
    [x, y, z, ...r] as unknown as Transform;
  /** A tower of a brick and a plate on the mat at x 10 (p0, p1), and a brick on its own at x 90 (p2). */
  function twoPieces(): Store<BuildState, BuildCommand, BuildEvent> {
    const store = session();
    must(store, { kind: "add-part", ldraw: "brick", colour: 4, transform: at(10, ON_MAT, 10) });
    must(store, { kind: "add-part", ldraw: "plate", colour: 1, transform: at(10, ON_MAT - 8, 10) });
    must(store, { kind: "add-part", ldraw: "brick", colour: 2, transform: at(90, ON_MAT, 10) });
    return store;
  }

  it("moves the piece as one onto the other, keeping its shape, its IDs and its own joins", () => {
    const store = twoPieces();
    const result = store.propose({ kind: "move-group", parts: ["p0", "p1"], by: by(80, -24, 0) }, AT);
    expect(result.ok && result.events.map((e) => e.type)).toEqual(["build.group-moved"]);
    expect(store.state.assembly.parts.map((p) => [p.id, p.transform])).toEqual([
      ["p0", at(90, ON_MAT - 24, 10)],
      ["p1", at(90, ON_MAT - 32, 10)],
      ["p2", at(90, ON_MAT, 10)],
    ]);
    expect(store.state.assembly.connections).toEqual([
      { a: "p0", b: "p1", kind: "stud" },
      { a: "p2", b: "p0", kind: "stud" },
    ]);
    // And back onto the mat, turned a quarter: its join to the other piece goes, its own stays.
    must(store, { kind: "move-group", parts: ["p0", "p1"], by: by(-80, 24, 80, [0, 0, 1, 0, 1, 0, -1, 0, 0]) });
    expect(store.state.assembly.parts.slice(0, 2).map((p) => p.transform.slice(0, 3))).toEqual([
      [-70, ON_MAT, -10],
      [-70, ON_MAT - 8, -10],
    ]);
    expect(store.state.assembly.connections).toEqual([{ a: "p0", b: "p1", kind: "stud" }]);
  });

  it("puts a piece down only where it joins something, through nothing and not into the mat", () => {
    const store = twoPieces();
    for (const move of [by(80, 0, 0), by(80, -60, 0), by(0, 8, 0), by(5, 0, 0), by(0, -100, 0)]) {
      expect(store.propose({ kind: "move-group", parts: ["p0", "p1"], by: move }, AT).ok).toBe(false);
    }
    expect(store.propose({ kind: "move-group", parts: [], by: by(0, 0, 0) }, AT).ok).toBe(false);
    expect(store.propose({ kind: "move-group", parts: ["p9"], by: by(0, 0, 0) }, AT).ok).toBe(false);
    expect(store.state.assembly.parts[0]?.transform).toEqual(at(10, ON_MAT, 10));
  });

  it("put on under the model, lifts the model to stand on it, as a part put on underneath does", () => {
    const store = twoPieces();
    // The tower's plate into the lone brick's anti-stud from below: the tower reaches 32 LDU into the mat.
    const result = store.propose({ kind: "move-group", parts: ["p0", "p1"], by: by(80, 32, 0) }, AT);
    expect(result.ok && result.events.map((e) => e.type)).toEqual(["build.group-moved", "build.lifted"]);
    expect(store.state.assembly.parts.map((p) => [p.id, p.transform[1]])).toEqual([
      ["p0", ON_MAT],
      ["p1", ON_MAT - 8],
      ["p2", ON_MAT - 32],
    ]);
    // Not joined, it never goes into the mat.
    expect(store.propose({ kind: "move-group", parts: ["p0", "p1"], by: by(160, 40, 0) }, AT).ok).toBe(false);
  });

  it("won't move a piece out from under a part that stands on it", () => {
    const store = twoPieces();
    must(store, { kind: "add-part", ldraw: "brick2", colour: 1, transform: at(20, ON_MAT - 32, 10) });
    const refused = store.propose({ kind: "move-group", parts: ["p0"], by: by(0, 0, 80) }, AT);
    expect(!refused.ok && refused.reason).toMatch(/stands on it/);
  });

  it("lifts only the piece being built apart when a part goes under it, not the model beside it", () => {
    const store = twoPieces();
    must(store, { kind: "add-part", ldraw: "plate", colour: 1, transform: at(10, 0, 10), piece: ["p0", "p1"] });
    expect(store.state.assembly.parts.map((p) => [p.id, p.transform[1]])).toEqual([
      ["p0", ON_MAT - 8],
      ["p1", ON_MAT - 16],
      ["p2", ON_MAT],
      ["p3", -8],
    ]);
    // Not building apart, the whole model goes up, as before.
    must(store, { kind: "add-part", ldraw: "plate", colour: 1, transform: at(90, 0, 10) });
    expect(store.state.assembly.parts.map((p) => p.transform[1])).toEqual([
      ON_MAT - 16,
      ON_MAT - 24,
      ON_MAT - 8,
      -16,
      -8,
    ]);
  });
});

describe("pieces by touch", () => {
  it("groups parts that touch, joined or not, and keeps apart ones that don't", () => {
    const f = fitter();
    const parts = [
      { ldraw: "brick", colour: 4, transform: at(10, -24, 10) },
      { ldraw: "brick", colour: 4, transform: at(90, -24, 10) },
      { ldraw: "plate", colour: 1, transform: at(10, -32, 10) },
      // Beside the first brick, touching its side but joined to nothing.
      { ldraw: "brick", colour: 2, transform: at(30, -24, 10) },
    ];
    expect(clustersOf(f, parts).map((c) => c.map((p) => parts.indexOf(p)))).toEqual([[0, 2, 3], [1]]);
  });
});

describe("a piece judged as its own search would", () => {
  it("fits where the search puts it, and nowhere else", () => {
    const f = fitter();
    const model: FitPart[] = [{ ...part("brick2", 0), pose: { r: I, t: [40, 0, 0] } }, part("brick2", 0)];
    // A 1x2 brick with a plate on its left stud.
    const piece: FitPart[] = [
      { ldraw: "brick2", colour: 4, pose: { r: I, t: [0, 0, 0] } },
      { ldraw: "plate", colour: 1, pose: { r: I, t: [-10, -8, 0] } },
    ];
    const candidates = f.candidates(model, piece);
    expect(candidates.length).toBeGreaterThan(4);
    for (const c of candidates) expect(f.fitsGroup(model, groupAt(piece, c.pose))).toBe(c.joins > 0);
    expect(f.fitsGroup(model, groupAt(piece, { r: I, t: [300, 0, 0] }))).toBe(false);
  });
});
