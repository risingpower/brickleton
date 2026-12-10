import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { dataRoot, describeWithLocalData, missingLocalData } from "./local-data.ts";

describe("missingLocalData", () => {
  it("reports paths absent from data/", () => {
    expect(missingLocalData(["__definitely_not_here__/x.json"])).toEqual(["__definitely_not_here__/x.json"]);
  });

  it("does not report paths that exist", () => {
    const dir = mkdtempSync(join(tmpdir(), "brickleton-"));
    const file = join(dir, "present.json");
    writeFileSync(file, "{}");
    expect(missingLocalData([relative(dataRoot, file)])).toEqual([]);
  });
});

describe("describeWithLocalData", () => {
  let ran = false;
  describeWithLocalData("a block whose data is missing", ["__definitely_not_here__/x.json"], () => {
    ran = true;
  });

  it("never runs the body when the data is missing, so a body that reads the files cannot throw", () => {
    expect(ran).toBe(false);
  });
});
