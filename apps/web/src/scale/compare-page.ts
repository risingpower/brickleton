// One model in one version (full bricks or a baked distance version) under the game look, framed
// by a camera that depends only on the model's bounds, with one part highlighted by its ID.
// The harness shoots every version and lays them side by side.
// ?scale=compare&model=b3m1&version=near[&part=p1a]
import type { BakedMeshData } from "@brickleton/render";
import { createViewport, showModel } from "@brickleton/render";
import { loadModels } from "./load.ts";

export interface CompareApi {
  readonly page: "compare";
  readonly model: string;
  readonly version: string;
  readonly partId: string;
  readonly triangles: number;
  ready(): Promise<void>;
}

declare global {
  interface Window {
    __compare?: CompareApi;
  }
}

/** Visible area per part index in a mesh. */
function areaByPart(mesh: BakedMeshData): Map<number, number> {
  const out = new Map<number, number>();
  const p = mesh.positions;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a = 0, b = 0, c = 0] = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]].map((v) => (v ?? 0) * 3);
    const u = [(p[b] ?? 0) - (p[a] ?? 0), (p[b + 1] ?? 0) - (p[a + 1] ?? 0), (p[b + 2] ?? 0) - (p[a + 2] ?? 0)];
    const w = [(p[c] ?? 0) - (p[a] ?? 0), (p[c + 1] ?? 0) - (p[a + 1] ?? 0), (p[c + 2] ?? 0) - (p[a + 2] ?? 0)];
    const [ux = 0, uy = 0, uz = 0] = u;
    const [wx = 0, wy = 0, wz = 0] = w;
    const area = Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
    const part = mesh.parts[mesh.indices[t] ?? 0] ?? 0;
    out.set(part, (out.get(part) ?? 0) + area);
  }
  return out;
}

export async function runCompare(canvas: HTMLCanvasElement, set: string, params: URLSearchParams): Promise<void> {
  const viewport = createViewport(canvas, { look: "game" });
  const { models } = await loadModels(set);
  const key = params.get("model") ?? models[0]?.key;
  const model = models.find((m) => m.key === key);
  if (model === undefined) throw new Error(`no model "${key}"`);
  const version = params.get("version") ?? "near";
  const mesh =
    version === "full"
      ? await model.loadFull()
      : version === "near" || version === "mid" || version === "far"
        ? model.versions[version]
        : undefined;
  if (mesh === undefined) throw new Error(`no version "${version}"`);

  // The requested part, else the part with the second-largest visible area in the far version
  // (the largest is usually the base plate): big and on the outside, so it shows in every version.
  const requested = params.get("part");
  let partIndex = requested === null ? -1 : model.partIds.indexOf(requested);
  if (partIndex < 0) {
    const ranked = [...areaByPart(model.versions.far)].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    partIndex = ranked[1]?.[0] ?? ranked[0]?.[0] ?? 0;
  }
  showModel(viewport, mesh, model.bounds, partIndex);

  window.__compare = {
    page: "compare",
    model: model.key,
    version,
    partId: model.partIds[partIndex] ?? "",
    triangles: mesh.indices.length / 3,
    ready: async () => {
      for (let i = 0; i < 10; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
    },
  };
}
