import { describe, expect, it } from "vitest";

describe("core entry points", () => {
  it("load in a plain JS runtime without DOM globals", async () => {
    expect("document" in globalThis).toBe(false);
    await expect(import("../src/index.ts")).resolves.toBeDefined();
    await expect(import("../src/read.ts")).resolves.toBeDefined();
  });
});
