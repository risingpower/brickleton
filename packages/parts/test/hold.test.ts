// The part in hand on the Build screen, with real parts from the local part cache (data/cache/parts,
// `pnpm builder-parts`): it stays the way it's held, goes where the pointer is by the point it's held by, and is judged
// that way round only. A real case: a 2x6 plate onto a wheel plate with its wheels on, pointed at its top.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { dataRoot, describeWithLocalData } from "../../../tests/helpers/local-data.ts";
import {
  type Aim,
  type FitPart,
  Fitter,
  flipped,
  type Held,
  heldAt,
  nextGrab,
  placeHeld,
  tilted,
  turned,
  UPRIGHT,
  whyNotHeld,
  withGround,
} from "../../core/src/index.ts";
import { decodePartMesh } from "../src/index.ts";

const PARTS = ["4600", "4624", "3795"];
const file = (id: string): string => join(dataRoot, "cache/parts", `${id}.bkpm`);
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;

describeWithLocalData(
  "the part in hand",
  PARTS.map((id) => join("cache/parts", `${id}.bkpm`)),
  () => {
    const meshes = new Map(PARTS.map((id) => [id, decodePartMesh(new Uint8Array(readFileSync(file(id))).buffer)]));
    const fitter = new Fitter(
      withGround((id) => {
        const m = meshes.get(id);
        return m === undefined ? undefined : { connectors: m.connectors, triangles: m.fit ?? [] };
      }),
    );
    // A 2x2 wheel plate (its top at y = 0) with a wheel on each of its two pins.
    const plate: FitPart = { ldraw: "4600", colour: 72, pose: { r: I, t: [0, 0, 0] } };
    const model: FitPart[] = [plate];
    for (const c of fitter.candidates(model, [{ ldraw: "4624", colour: 0, pose: { r: I, t: [0, 0, 0] } }])) {
      if (model.length === 3) break;
      const wheel: FitPart = { ldraw: "4624", colour: 0, pose: c.pose };
      if (c.joins > 0 && !fitter.collides(model, wheel)) model.push(wheel);
    }
    const places = fitter
      .candidates(model, [{ ldraw: "3795", colour: 72, pose: { r: I, t: [0, 0, 0] } }])
      .filter((c) => c.joins > 0)
      .map((c) => c.pose);
    const onTop: Aim = { point: [0, 0, 0], normal: [0, -1, 0] };
    const strip = (r = UPRIGHT, grab?: Held["grab"]): Held => ({
      ldraw: "3795",
      colour: 72,
      r,
      ...(grab === undefined ? {} : { grab }),
    });

    it("has the wheels on, so the strip has something to bump into", () => {
      expect(model.length).toBe(3);
    });

    it("won't put the strip along the axle over the plate's middle: it would bump into a wheel, and says so", () => {
      // The wheels rise above the plate's top, so a strip along the axle can only hang off it, one row on.
      expect(placeHeld(fitter, strip(), places, onTop)).toBeUndefined();
      const there = heldAt(fitter, strip(), onTop);
      expect(there.r).toEqual(UPRIGHT);
      expect(fitter.lowest({ ldraw: "3795", colour: 72, pose: there })).toBeCloseTo(0, 3); // red, on the plate's top
      const why = whyNotHeld(fitter, model, { ldraw: "3795", colour: 72, pose: there }, (p) => p.ldraw, true);
      expect(why).toBe("it bumps into the 4624");
    });

    it("turned with R, puts it on the plate's top across the axle, held by its middle over the point pointed at", () => {
      const r = turned(UPRIGHT);
      const pose = placeHeld(fitter, strip(r), places, onTop);
      expect(pose).toBeDefined();
      expect(pose?.r).toEqual(r);
      const part: FitPart = { ldraw: "3795", colour: 72, pose: pose ?? { r: I, t: [0, 0, 0] } };
      expect(fitter.lowest(part)).toBeCloseTo(0, 3); // its underside on the plate's top
      const [lo, hi] = fitter.bounds(part);
      expect(hi[2] - lo[2]).toBeGreaterThan(hi[0] - lo[0]); // across the axle
      expect(lo[2]).toBeLessThan(-20); // overhanging the 2x2 plate front and back, evenly
      expect(hi[2]).toBeGreaterThan(20);
      expect((lo[0] + hi[0]) / 2).toBeCloseTo(0, 0);
      expect((lo[2] + hi[2]) / 2).toBeCloseTo(0, 0);
      expect(fitter.fits(model, part)).toBe(true);
    });

    it("moves the point it's held by along the strip with Q and E, so it overhangs one way or the other", () => {
      const r = turned(UPRIGHT);
      const held = strip(r);
      const onStud: Aim = { point: [-10, 0, 10], normal: [0, -1, 0] }; // pointing at one of the plate's studs
      // E from the middle holds it by its first connection, and again by the next one along.
      const one = nextGrab(fitter, held, onTop.normal);
      const two = one === "middle" ? "middle" : nextGrab(fitter, strip(r, one), onTop.normal);
      expect(one).not.toBe("middle");
      expect(two).not.toBe("middle");
      const first = placeHeld(fitter, strip(r, one === "middle" ? undefined : one), places, onStud);
      const second = placeHeld(fitter, strip(r, two === "middle" ? undefined : two), places, onStud);
      expect(first?.r).toEqual(r);
      expect(second?.r).toEqual(r);
      // Same plate, same pointer, the strip one stud along.
      const moved = Math.hypot((second?.t[0] ?? 0) - (first?.t[0] ?? 0), (second?.t[2] ?? 0) - (first?.t[2] ?? 0));
      expect(moved).toBeCloseTo(20, 3);
      expect(fitter.lowest({ ldraw: "3795", colour: 72, pose: second ?? { r: I, t: [0, 0, 0] } })).toBeCloseTo(0, 3);
      // Q goes back the way E came, to the middle.
      expect(nextGrab(fitter, strip(r, one === "middle" ? undefined : one), onTop.normal, true)).toBe("middle");
    });

    it("never turns a part held on its side to make it fit: it can't go there that way, and says so", () => {
      const r = tilted(UPRIGHT);
      expect(placeHeld(fitter, strip(r), places, onTop)).toBeUndefined();
      const there = heldAt(fitter, strip(r), onTop);
      expect(there.r).toEqual(r);
      const why = whyNotHeld(fitter, model, { ldraw: "3795", colour: 72, pose: there }, (p) => p.ldraw, true);
      expect(why).toMatch(/bumps into|this way round/);
    });

    it("puts a wheel on when its pin's flat end is pointed at: the wheel goes on over it", () => {
      // The pin end is a flat face, but the wheel goes on past it, so its side is nowhere near it (60009's last rear
      // rim, 5 Nov: pointing at the pin's end found nothing).
      const bare: FitPart[] = [plate];
      const onPins = fitter
        .candidates(bare, [{ ldraw: "4624", colour: 0, pose: { r: I, t: [0, 0, 0] } }])
        .filter((c) => c.joins > 0)
        .map((c) => c.pose);
      const [, hi] = fitter.bounds(plate);
      const near = onPins.find((p) => p.t[0] > 0);
      if (near === undefined) throw new Error("no place on the +x pin");
      const end: Aim = { point: [hi[0], near.t[1], near.t[2]], normal: [1, 0, 0] };
      const wheel: Held = { ldraw: "4624", colour: 0, r: near.r };
      expect(placeHeld(fitter, wheel, onPins, end)).toEqual({ r: near.r, t: near.t });
      // Pointing at the plate's top, it still doesn't wrap the wheel round the plate.
      const top: Aim = { point: [20, -4, 0], normal: [0, -1, 0] };
      expect(placeHeld(fitter, wheel, onPins, top)).toBeUndefined();
    });

    it("turns over and back, and four quarter turns or tilts come back to how it was held", () => {
      expect(flipped(flipped(UPRIGHT))).toEqual(UPRIGHT);
      expect(turned(turned(turned(turned(UPRIGHT))))).toEqual(UPRIGHT);
      expect(tilted(tilted(UPRIGHT), true)).toEqual(UPRIGHT);
      expect(tilted(UPRIGHT, true)).toEqual(tilted(tilted(tilted(UPRIGHT))));
      expect(turned(turned(UPRIGHT), true)).toEqual(UPRIGHT);
    });
  },
);
