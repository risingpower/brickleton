// The window.__look contract as the harness sees it. Mirrors apps/web/src/look.ts;
// the harness validates behaviour at runtime, so drift fails loudly.
interface LookSample {
  readonly durationMs: number;
  readonly frameTimesMs: readonly number[];
  readonly hiddenAtAnyPoint: boolean;
  readonly drawCalls: number;
  readonly triangles: number;
}

interface Window {
  __look?: {
    readonly scene: string;
    readonly gpuRenderer: string;
    readonly gpuVendor: string;
    readonly devicePixelRatio: number;
    readonly views: readonly string[];
    setView(name: string): Promise<void>;
    sample(durationMs: number): Promise<LookSample>;
    gpuBytesEstimate(): number;
  };
  __lookError?: string;
}

// The scale-test page's window.__scale (apps/web/src/scale/town-page.ts), as the harness uses it.
interface ScaleSample {
  readonly durationMs: number;
  readonly frameTimesMs: readonly number[];
  readonly hiddenAtAnyPoint: boolean;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly mainPassTriangles: number;
  readonly versions: Readonly<Record<string, number>>;
}

interface ScalePick {
  readonly building: number;
  readonly partIndex: number;
  readonly partId: string;
  readonly full: boolean;
}

interface Window {
  __scale?: {
    readonly page: string;
    readonly gpuRenderer: string;
    readonly gpuVendor: string;
    readonly devicePixelRatio: number;
    readonly loadMs: number;
    readonly cacheLoadMs: number;
    readonly timings: Readonly<Record<string, number>>;
    readonly views: readonly string[];
    readonly buildings: number;
    setView(name: string): Promise<void>;
    sample(durationMs: number): Promise<ScaleSample>;
    swap(
      building: number,
      full: boolean,
    ): Promise<{ totalMs: number; fetchMs: number; geometryMs: number; frameMs: number }>;
    screenOf(building: number): { x: number; y: number } | undefined;
    lastPick(): ScalePick | undefined;
    hitTest(x: number, y: number): ScalePick | undefined;
    memory(): { jsHeapBytes: number | null; gpuBytesEstimate: number };
  };
  __scaleError?: string;
}

interface Window {
  __compare?: {
    readonly page: string;
    readonly model: string;
    readonly version: string;
    readonly partId: string;
    readonly triangles: number;
    ready(): Promise<void>;
  };
}

// The game's window.__game (apps/web/src/game/game.ts), as the shots harness uses it.
interface Window {
  __game?: {
    readonly ready: true;
    frameStats(): { readonly drawCalls: number; readonly triangles: number };
    state(): {
      readonly plates: { readonly width: number; readonly depth: number };
      readonly builds: Readonly<
        Record<
          string,
          {
            readonly id: string;
            readonly name: string;
            readonly model?: string;
            /** The set copy it came from, if any. */
            readonly set?: string;
            readonly footprint: { width: number; depth: number };
          }
        >
      >;
      readonly placements: Readonly<
        Record<string, { readonly id: string; readonly build: string; readonly x: number; readonly z: number }>
      >;
      readonly parked?: Readonly<Record<string, { readonly build: string; readonly host: string }>>;
      readonly roads?: { readonly edges: Readonly<Record<string, unknown>> };
    };
    startPlacing(build: string): void;
    hover(x: number, z: number): void;
    commit(): { ok: boolean; reason?: string };
    turn(): void;
    cancel(): void;
    select(placement: string | undefined): void;
    lookAt(x: number, z: number, distance: number, azimuthDeg?: number, elevationDeg?: number): Promise<void>;
    spotFor(build: string, turns?: 0 | 1 | 2 | 3): { x: number; z: number } | undefined;
    screenOf(x: number, z: number): { x: number; y: number };
    openTreasurer(): void;
    openParts(): void;
    /** How many parts of a build show as missing (blueprint ghosts). */
    missingCount(build: string): number;
    setBrush(kind: "grass" | "road" | "water" | undefined): void;
    paint(px: number, pz: number): { ok: boolean; reason?: string };
    centreOf(placement: string): { x: number; z: number } | undefined;
    unpack(build: string): Promise<void>;
    reset(): Promise<void>;
    agents(): readonly {
      readonly build: string;
      readonly kind: string;
      readonly mode: string;
      readonly x: number;
      readonly z: number;
      readonly y: number;
      readonly heading: number;
      readonly speed: number;
      readonly airborne: boolean;
      readonly skid: boolean;
      readonly knocked?: { readonly since: number; readonly left: number };
    }[];
    tap(build: string, mover?: number): void;
    buildRoad(
      from: { x: number; z: number },
      to: { x: number; z: number },
      bend?: { x: number; z: number },
    ): { ok: boolean; reason?: string };
    paintTiles(tiles: readonly number[], ground?: string, zone?: string): { ok: boolean; reason?: string };
    grow(east: number, south: number): { ok: boolean; reason?: string };
    setEvening(on: boolean): void;
    celebrate(build: string): void;
    alarm(build: string): void;
    incident(): { readonly build: string; readonly engine?: string; readonly arrived: boolean } | undefined;
    freeze(poses?: readonly unknown[] | null): readonly unknown[];
    drive(build: string | undefined): void;
    knocked(): readonly string[];
    openBuilder(): void;
    builder: {
      hold(ldraw: string, colour: number): Promise<void>;
      add(ldraw: string, colour: number, transform: readonly number[]): Promise<{ ok: boolean; reason?: string }>;
      aim(x: number, y: number): Promise<boolean>;
      click(): void;
      turn(): void;
      screenOf(point: readonly [number, number, number]): { x: number; y: number };
      frameAll(): void;
      parts(): number;
      booklet(set: string, model: string, options?: { readonly reader?: boolean }): Promise<boolean>;
      step(index: number): void;
      hints(): number;
      reader(): string | undefined;
      lift(): number;
      ghost(): readonly number[] | undefined;
      aimed(): { part: string | undefined; point: readonly number[]; normal: readonly number[] } | undefined;
      heldTurn(): readonly number[] | undefined;
      bestHint(): { top: readonly number[]; transform: readonly number[] } | undefined;
      placed(): { ldraw: string; transform: readonly number[] }[];
      matOffset(ldraw: string, transform: readonly number[]): Promise<[number, number, number] | undefined>;
      setHints(on: boolean): void;
      modelTurn(): readonly number[];
      hintList(): (readonly number[])[];
      boxOf(ldraw: string, transform: readonly number[]): Promise<[readonly number[], readonly number[]] | undefined>;
      stepInfo(): { index: number; of: number; left: { ldraw: string; colour: number; qty: number }[] } | undefined;
      setTray():
        | {
            source: "set" | "bin";
            groups: { group: string; parts: { ldraw: string; colour: number; qty: number; left: number }[] }[];
          }
        | undefined;
      pieces(): { all: number[][]; apart: number[] | undefined };
      pickUpPiece(part: string): void;
      carried():
        | {
            ids: string[];
            hints: number;
            ghost: (readonly number[])[] | undefined;
            glowTop: readonly number[] | undefined;
            places: (readonly number[])[];
            hintWhy: string;
          }
        | undefined;
      setApart(isApart: boolean): void;
      apartRoom(): { x: number; z: number; size: number } | undefined;
    };
  };
}
