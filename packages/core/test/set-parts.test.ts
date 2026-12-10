import { describe, expect, it } from "vitest";
import {
  parseSetParts,
  SET_PARTS_FORMAT,
  SET_PARTS_VERSION,
  type SetParts,
  setPartsLeft,
  trayGroupOf,
} from "../src/index.ts";

const box: SetParts = {
  format: SET_PARTS_FORMAT,
  version: SET_PARTS_VERSION,
  set: "90001-1",
  parts: [
    { ldraw: "3001", colour: 4, qty: 2, name: "Brick 2 x 4", group: "Bricks" },
    { ldraw: "3001", colour: 15, qty: 1, name: "Brick 2 x 4", group: "Bricks" },
    { ldraw: "3023", colour: 4, qty: 3, name: "Plate 1 x 2", group: "Plates" },
    { ldraw: "4624", colour: 15, qty: 4, name: "Wheel", group: "Wheels & vehicles" },
    { ldraw: "30171", colour: 0, qty: 1, name: "Minifig Cap Aviator", group: "Minifig bits" },
  ],
  missing: 2,
};

describe("a set's parts", () => {
  it("reads a set's parts file, and refuses one that isn't", () => {
    const read = parseSetParts(JSON.parse(JSON.stringify(box)));
    expect(read).toEqual({ ok: true, parts: box });
    expect(parseSetParts({ ...box, parts: [{ ldraw: "3001", colour: 4, qty: 0, name: "", group: "Bricks" }] }).ok).toBe(
      false,
    );
    expect(parseSetParts({ ...box, parts: [{ ...box.parts[0], group: "Stickers" }] }).ok).toBe(false);
    expect(parseSetParts({ ...box, set: "../x" }).ok).toBe(false);
    expect(parseSetParts(null).ok).toBe(false);
  });

  it("puts Rebrickable's categories in the tray's groups, minifig bits apart and stickers left out", () => {
    expect(trayGroupOf("Bricks")).toBe("Bricks");
    expect(trayGroupOf("Bricks Special")).toBe("Bricks");
    expect(trayGroupOf("Bricks Sloped")).toBe("Slopes");
    expect(trayGroupOf("Bricks Curved")).toBe("Slopes");
    expect(trayGroupOf("Bricks Round and Cones")).toBe("Round");
    expect(trayGroupOf("Plates Round Curved and Dishes")).toBe("Round");
    expect(trayGroupOf("Plates Special")).toBe("Plates");
    expect(trayGroupOf("Tiles Special")).toBe("Tiles");
    expect(trayGroupOf("Windows and Doors")).toBe("Windows & doors");
    expect(trayGroupOf("Windscreens and Fuselage")).toBe("Windows & doors");
    expect(trayGroupOf("Wheels and Tyres")).toBe("Wheels & vehicles");
    expect(trayGroupOf("Transportation - Land")).toBe("Wheels & vehicles");
    expect(trayGroupOf("Technic Pins")).toBe("Technic");
    expect(trayGroupOf("Minifig Accessories")).toBe("Minifig bits");
    expect(trayGroupOf("Minifig Headwear")).toBe("Minifig bits");
    expect(trayGroupOf("Hinges, Arms and Turntables")).toBe("Other");
    expect(trayGroupOf("Stickers")).toBeUndefined();
  });

  it("counts a model's parts against the box by part and colour, and groups what is left", () => {
    const tray = setPartsLeft(box, [
      { ldraw: "3001", colour: 4 },
      { ldraw: "3001", colour: 4 },
      { ldraw: "3001", colour: 4 }, // one more than the box has: none left, never fewer
      { ldraw: "3023", colour: 4 },
      { ldraw: "3023", colour: 1 }, // not in the box in blue: takes nothing from the red ones
      { ldraw: "3005", colour: 4 }, // from the loose bin: not in the box at all
    ]);
    expect(tray.map((g) => g.group)).toEqual(["Bricks", "Plates", "Wheels & vehicles", "Minifig bits"]);
    const left = Object.fromEntries(tray.flatMap((g) => g.parts.map((p) => [`${p.ldraw}/${p.colour}`, p.left])));
    expect(left).toEqual({ "3001/4": 0, "3001/15": 1, "3023/4": 2, "4624/15": 4, "30171/0": 1 });
  });

  it("counts a part in another mould variant against the box, once the exact ones are counted", () => {
    const tray = setPartsLeft(box, [
      { ldraw: "3023b", colour: 4 }, // a booklet's 3023b is the box's 3023
      { ldraw: "3023", colour: 4 },
      { ldraw: "3001a", colour: 15 },
    ]);
    const left = Object.fromEntries(tray.flatMap((g) => g.parts.map((p) => [`${p.ldraw}/${p.colour}`, p.left])));
    expect(left["3023/4"]).toBe(1);
    expect(left["3001/15"]).toBe(0);
    expect(left["3001/4"]).toBe(2);
  });

  it("leaves the box as it is when nothing is built", () => {
    const tray = setPartsLeft(box, []);
    expect(tray.flatMap((g) => g.parts.map((p) => p.left))).toEqual(box.parts.map((p) => p.qty));
  });
});
