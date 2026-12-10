import { describe, expect, it } from "vitest";
import { chooseVersion, DEFAULT_TOWN_OPTIONS } from "../src/town.ts";

const options = DEFAULT_TOWN_OPTIONS; // near above 200 px, mid above 40 px, 10% hysteresis

describe("chooseVersion", () => {
  it("draws near when big, mid in between and far when small", () => {
    expect(chooseVersion(400, "far", options)).toBe("near");
    expect(chooseVersion(100, "far", options)).toBe("mid");
    expect(chooseVersion(10, "near", options)).toBe("far");
  });

  it("does not flicker on a threshold: it needs 10% past it to change either way", () => {
    expect(chooseVersion(210, "mid", options)).toBe("mid");
    expect(chooseVersion(221, "mid", options)).toBe("near");
    expect(chooseVersion(190, "near", options)).toBe("near");
    expect(chooseVersion(179, "near", options)).toBe("mid");
    expect(chooseVersion(42, "far", options)).toBe("far");
    expect(chooseVersion(38, "mid", options)).toBe("mid");
    expect(chooseVersion(35, "mid", options)).toBe("far");
  });
});
