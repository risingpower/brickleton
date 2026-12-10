// Real parts on the Build screen's mat, from the local part cache (data/cache/parts, `pnpm builder-parts`):
// each stands on the mat's studs, on the stud grid only, beside the model as well as on it, and never in the mat.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { dataRoot, describeWithLocalData } from "../../../tests/helpers/local-data.ts";
import {
  type BuildCommand,
  type BuildEvent,
  type BuildState,
  buildModel,
  emptyAssembly,
  Fitter,
  Store,
  type Transform,
  withGround,
} from "../../core/src/index.ts";
import { decodePartMesh } from "../src/index.ts";

const PARTS = ["3004", "3245c", "3001", "3023b"];
const file = (id: string): string => join(dataRoot, "cache/parts", `${id}.bkpm`);
const AT = "2026-11-04T12:00:00Z";
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const TURN = [0, 0, 1, 0, 1, 0, -1, 0, 0]; // a quarter turn about the vertical
const at = (x: number, y: number, z: number, r = I): Transform => [x, y, z, ...r] as unknown as Transform;

describeWithLocalData(
  "real parts on the build mat",
  PARTS.map((id) => join("cache/parts", `${id}.bkpm`)),
  () => {
    const meshes = new Map(PARTS.map((id) => [id, decodePartMesh(new Uint8Array(readFileSync(file(id))).buffer)]));
    const session = (): Store<BuildState, BuildCommand, BuildEvent> =>
      new Store(
        buildModel(
          new Fitter(
            withGround((id) => {
              const m = meshes.get(id);
              return m === undefined ? undefined : { connectors: m.connectors, triangles: m.fit ?? [] };
            }),
          ),
          emptyAssembly("mat-test", "Mat test"),
        ),
      );
    const tries = (store: Store<BuildState, BuildCommand, BuildEvent>, ldraw: string, t: Transform): boolean =>
      store.propose({ kind: "add-part", ldraw, colour: 4, transform: t }, AT).ok;

    it("stands a part on the stud grid only, either way round", () => {
      const store = session();
      // A 1x2x2 brick (48 LDU tall) is two studs along x: its middle is between two of the mat's studs.
      expect(tries(store, "3245c", at(10, -48, 10))).toBe(false);
      expect(tries(store, "3245c", at(0, -48, 0))).toBe(false);
      expect(tries(store, "3245c", at(0, -48, 10))).toBe(true);
      // A 2x4 brick turned a quarter, beside it.
      expect(tries(store, "3001", at(80, -24, 10, TURN))).toBe(false);
      expect(tries(store, "3001", at(80, -24, 0, TURN))).toBe(true);
    });

    it("puts a brick beside another on the mat, and a plate under one lifts the model", () => {
      const store = session();
      expect(tries(store, "3004", at(0, -24, 10))).toBe(true);
      expect(tries(store, "3004", at(0, -24, 30))).toBe(true);
      expect(tries(store, "3004", at(0, -24, 30))).toBe(false); // where one already is
      expect(tries(store, "3023b", at(0, 8, 10))).toBe(false); // in the mat, under nothing
      expect(tries(store, "3023b", at(0, 0, 50))).toBe(false); // in the mat, beside the model
      // Under the first brick, on its anti-studs: the model goes up a plate (8 LDU) to stand on it.
      expect(tries(store, "3023b", at(0, 0, 10))).toBe(true);
      expect(store.state.assembly.parts.map((p) => p.transform[1])).toEqual([-32, -32, -8]);
    });
  },
);
