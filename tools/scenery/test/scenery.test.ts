import { type BrickletonSceneryKind, determinant, parseAssembly } from "@brickleton/core";
import { describe, expect, it } from "vitest";
import { assemblyOf, SCENERY } from "../src/catalog.ts";

const MIAMI_KINDS: readonly BrickletonSceneryKind[] = [
  "palm",
  "palm-tall",
  "umbrella",
  "umbrella-teal",
  "lifeguard",
  "lamp-deco",
  "flowers",
];

describe("scenery catalog", () => {
  it("defines valid original assemblies for every classic and Miami scenery kind", () => {
    for (const kind of MIAMI_KINDS) {
      expect(SCENERY[kind], `missing scenery "${kind}"`).toBeDefined();
    }
    for (const [key, entry] of Object.entries(SCENERY)) {
      const assembly = assemblyOf(key, entry.name, entry.pieces);
      const parsed = parseAssembly(assembly);
      expect(parsed.ok, `${key}: ${parsed.ok ? "" : parsed.errors.join("; ")}`).toBe(true);
      expect(assembly.parts.length).toBeGreaterThan(0);
      for (const part of assembly.parts) {
        // Every part uses a proper right-handed rotation (determinant = +1, no reflections).
        expect(determinant(part.transform)).toBeCloseTo(1, 5);
      }
    }
  });

  it("gives Art Deco street lamps trans glowing tops for evening mode", () => {
    const deco = SCENERY["lamp-deco"];
    expect(deco).toBeDefined();
    const colours = new Set(deco?.pieces.map((p) => p[1]));
    // LDraw 46 (Trans-Yellow) and 57 (Trans-Neon-Orange) glow warm in evening mode.
    expect(colours.has(46)).toBe(true);
    expect(colours.has(57)).toBe(true);
  });
});
