import { describe, expect, it } from "vitest";
import { classifyPrimitive, FEATURE_BY_CODE, type MeshLod } from "../src/index.ts";
import { convert, TRI_UP } from "./helpers.ts";

const CCW = "0 BFC CERTIFY CCW";
const ID = "1 0 0 0 1 0 0 0 1";
const tri = (title: string) => [`0 ${title}`, CCW, `3 16 ${TRI_UP}`].join("\n");

function features(lod: MeshLod): string[] {
  return [...lod.triangleFeatures].map((code) => FEATURE_BY_CODE[code] ?? "?");
}

describe("classifyPrimitive", () => {
  it.each([
    ["stud", "stud"],
    ["stud2", "stud"],
    ["stud2a", "stud"],
    ["stud-logo3", "stud"],
    ["stud10", "stud"],
    ["stud15", "stud"],
    ["stud20", "stud"],
    ["stug-2x2", "stud"],
    ["stug2-1x6", "stud"],
    ["stug4", "stud"], // "~Moved to stug-4x4", a stud group
    ["stu2", "stud"], // legacy name for 8\stud
    ["stud3", "stud-under"],
    ["stud4", "stud-under"],
    ["stud4a", "stud-under"],
    ["stud4od", "stud-under"],
    ["stud4f2w", "stud-under"],
    ["stud8", "stud-under"],
    ["stud12", "stud-under"],
    ["stud16a", "stud-under"],
    ["stud2s2", "stud-under"],
    ["stud2s2e", "stud-under"],
    ["stu24", "stud-under"], // legacy name for 8\stud4
    ["stug4-1x3", "stud-under"],
    ["stug3-1x2", "stud-under"],
    ["2-4stud4", "stud-under"],
    ["logo", "logo"],
    ["logo5", "logo"],
    ["logo-ferrari-text", undefined],
    ["4-4cyli", undefined],
    ["box5", undefined],
  ])("%s is %s", (base, expected) => {
    expect(classifyPrimitive(base)).toBe(expected);
  });
});

describe("feature tags through the chain", () => {
  const library = {
    "p/stud.dat": tri("Stud"),
    "p/stud4.dat": tri("Stud Tube Open"),
    "p/logo3.dat": tri("Logo"),
    "p/stud-logo3.dat": ["0 Stud with logo", CCW, `1 16 0 0 0 ${ID} stud.dat`, `1 16 0 0 0 ${ID} logo3.dat`].join("\n"),
    "p/stug-1x2.dat": ["0 Stud Group", CCW, `1 16 0 0 0 ${ID} stud.dat`, `1 16 20 0 0 ${ID} stud.dat`].join("\n"),
    "p/8/stud14.dat": ["0 Stud Quatro", CCW, `1 16 0 0 0 ${ID} 8\\stud8.dat`].join("\n"),
    "p/8/stud8.dat": tri("Stud Duplo Tube"),
    "parts/s/stud-like.dat": tri("A subpart that happens to be named like a stud"),
    "parts/a.dat": [
      "0 Part",
      CCW,
      `3 16 ${TRI_UP}`,
      `1 16 0 0 0 ${ID} stud.dat`,
      `1 16 0 0 0 ${ID} stud4.dat`,
      `1 16 0 0 0 ${ID} stud-logo3.dat`,
      `1 16 0 0 0 ${ID} stug-1x2.dat`,
      `1 16 0 0 0 ${ID} 8\\stud14.dat`,
      `1 16 0 0 0 ${ID} s\\stud-like.dat`,
    ].join("\n"),
  };

  it("tags body, stud, stud-under and logo; the outermost stud primitive decides; logo wins", () => {
    const mesh = convert("a", library);
    expect(features(mesh.lods[0])).toEqual([
      "body",
      "stud",
      "stud-under",
      "stud", // stud-logo3 -> stud
      "logo", // stud-logo3 -> logo3
      "stud", // stug-1x2 -> stud
      "stud",
      "stud", // 8\stud14 (a top stud) -> 8\stud8 (a tube): outermost wins
      "body", // parts/s is never classified
    ]);
  });

  it("lod1 drops logos; lod2 also drops studs and stud-unders", () => {
    const mesh = convert("a", library);
    expect(features(mesh.lods[1])).not.toContain("logo");
    expect(features(mesh.lods[1]).length).toBe(8);
    expect(features(mesh.lods[2])).toEqual(["body", "body"]);
  });
});

describe("p/8 substitution", () => {
  const fan = (n: number) =>
    [
      `0 ${n}-segment fan`,
      CCW,
      ...Array.from({ length: n }, (_, k) => {
        const a = (2 * Math.PI * k) / n;
        const b = (2 * Math.PI * (k + 1)) / n;
        return `3 16 0 0 0 ${Math.cos(b)} 0 ${Math.sin(b)} ${Math.cos(a)} 0 ${Math.sin(a)}`;
      }),
    ].join("\n");

  it("uses p/8 primitives at lod1 and lod2 where a file of the same name exists, and p/ otherwise", () => {
    const mesh = convert("a", {
      "p/4-4disc.dat": fan(16),
      "p/8/4-4disc.dat": fan(8),
      "p/48/4-4ndis.dat": fan(48),
      "p/8/4-4ndis.dat": fan(8),
      "p/4-4edge.dat": fan(16), // no low-res version
      "parts/a.dat": [
        "0 Part",
        CCW,
        `1 16 0 0 0 ${ID} 4-4disc.dat`,
        `1 16 0 10 0 ${ID} 48\\4-4ndis.dat`,
        `1 16 0 20 0 ${ID} 4-4edge.dat`,
      ].join("\n"),
    });
    expect(mesh.lods.map((lod) => lod.triangleColours.length)).toEqual([16 + 48 + 16, 8 + 8 + 16, 8 + 8 + 16]);
  });
});
