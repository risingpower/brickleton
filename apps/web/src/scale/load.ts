// Loading baked models from the local mesh cache (data/bake/, served at /local-data/bake/).
import { decodeBakedModel } from "@brickleton/bake";
import { BUILD_TYPES, type BuildType } from "@brickleton/core";
import type { BakedMeshData, Rig, TownModel } from "@brickleton/render";

export const BAKE_URL = "/local-data/bake";

interface Manifest {
  readonly set: string;
  readonly models: readonly {
    readonly key: string;
    readonly id: string;
    readonly baked: string;
    readonly full: string;
    /** The bake's first guess at what the build is (manifests from before types have none). */
    readonly type?: string;
    /** The studs it covers (TownBuild.shape); manifests from before shapes have none. */
    readonly shape?: string;
    /** What moves on it (wheels, rotors, doors), from the booklet reader's play rig, if it has one. */
    readonly rig?: string;
  }[];
}

export interface LoadTimings {
  /** Fetching the manifest and every baked file. */
  readonly fetchMs: number;
  /** Decoding the files into typed arrays. */
  readonly decodeMs: number;
  readonly bytes: number;
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}. Run pnpm bake first.`);
  return response.arrayBuffer();
}

export async function loadModels(set: string): Promise<{
  models: TownModel[];
  types: ReadonlyMap<string, BuildType>;
  shapes: ReadonlyMap<string, string>;
  rigs: ReadonlyMap<string, Rig>;
  timings: LoadTimings;
}> {
  const started = performance.now();
  const response = await fetch(`${BAKE_URL}/${set}/manifest.json`);
  if (!response.ok) throw new Error(`No baked models for set ${set}: run pnpm bake ${set}.`);
  const manifest = (await response.json()) as Manifest;
  const files = await Promise.all(manifest.models.map((m) => fetchBytes(`${BAKE_URL}/${set}/${m.baked}`)));
  const fetched = performance.now();
  const models = manifest.models.map((entry, i): TownModel => {
    const bytes = files[i];
    if (bytes === undefined) throw new Error(`missing ${entry.baked}`);
    const baked = decodeBakedModel(bytes);
    const { near, mid, far } = baked.versions;
    if (!near || !mid || !far) throw new Error(`${entry.baked} lacks a distance version`);
    return {
      key: entry.key,
      name: baked.name,
      partIds: baked.partIds,
      parts: baked.parts,
      bounds: baked.bounds,
      versions: { near, mid, far },
      async loadFull(): Promise<BakedMeshData> {
        const full = decodeBakedModel(await fetchBytes(`${BAKE_URL}/${set}/${entry.full}`)).versions.full;
        if (!full) throw new Error(`${entry.full} has no full version`);
        return full;
      },
    };
  });
  const types = new Map<string, BuildType>();
  for (const entry of manifest.models) {
    const type = BUILD_TYPES.find((t) => t === entry.type);
    if (type !== undefined) types.set(entry.key, type);
  }
  const rigs = new Map<string, Rig>();
  await Promise.all(
    manifest.models.map(async (entry) => {
      if (entry.rig === undefined) return;
      const response = await fetch(`${BAKE_URL}/${set}/${entry.rig}`);
      if (response.ok) rigs.set(entry.key, (await response.json()) as Rig);
    }),
  );
  const shapes = new Map<string, string>();
  for (const entry of manifest.models) if (entry.shape !== undefined) shapes.set(entry.key, entry.shape);
  return {
    models,
    types,
    shapes,
    rigs,
    timings: {
      fetchMs: fetched - started,
      decodeMs: performance.now() - fetched,
      bytes: files.reduce((sum, f) => sum + f.byteLength, 0),
    },
  };
}
