// The Build screen: free build from the loose bin or a set's own parts, or a set step by step from its
// booklet. Opened for a set (a crate's Build it, or a booklet), the tray offers the set's parts, each with how many are
// left in the box, beside the loose bin. Pick a part from
// the tray and a colour, and it's held as a brick is held: it stays the way it's turned (R, T, F) and goes on the face
// pointed at by the point it's held by (Q, E), green where it goes, red (and why) where it can't; click to put it on,
// or drag it from the tray and let go. Core decides (build session): a part goes on only where placement says it joins
// the model or the mat's studs. Building a set, the tray holds what the step
// still wants and the booklet page shows beside the model; where a known build of the model is to hand, the places
// the part in hand goes glow on the model, and pointing near one snaps to it. A piece the booklet builds apart (a
// sub-build) is built apart here too, on the mat beside the model, which is out of play meanwhile; once built it is
// picked up whole and put on the model (Shift+M picks up any piece). Done saves the model as a free build, bakes it,
// and brings it to town.
import { type ColourTable, packParts, parseColourTable } from "@brickleton/bake";
import {
  type Aim,
  anchorOf,
  anchorsOf,
  asOneStep,
  type BookletModel,
  type BookletStep,
  BUILD_COLOURS,
  type BuildCommand,
  type BuildEvent,
  type BuildState,
  boxOf,
  buildModel,
  type CheckerStep,
  clustersOf,
  composePose,
  emptyAssembly,
  type FitPart,
  Fitter,
  fitPartOf,
  flipped,
  GROUND,
  groundNear,
  groupAt,
  groupHeldAt,
  type Held,
  type Hint,
  type HintPart,
  heldAt,
  hintOnRay,
  inversePose,
  joinsMat,
  LOOSE_BIN,
  type M3,
  movedBy,
  nextGrab,
  onTheMat,
  type Part,
  type PartId,
  type Pose,
  parseBookletHints,
  parseBookletSteps,
  parseCheckerSteps,
  parseReaderPlaces,
  parseReaderRanks,
  parseSetParts,
  placeGroup,
  placeHeld,
  placePiece,
  poseOfTransform,
  readerRequest,
  type SetParts,
  STUD_TOPS,
  type StepPart,
  type SteppedPart,
  Store,
  setPartsLeft,
  stepNeeds,
  subBuilds,
  supported,
  type Transform,
  tilted,
  transformOfPose,
  turned,
  UPRIGHT,
  type V3,
  whyNotHeld,
  withGround,
} from "@brickleton/core";
import { decodePartMesh, type PartMesh } from "@brickleton/parts";
import { type BakedMeshData, type BuildView, createBuildView } from "@brickleton/render";
import { Answers } from "./answers.ts";
import type { HintReply, HintRequest, ReaderHintRequest, Spot, SpotReply, SpotRequest } from "./fit-worker.ts";
import type { ColourNames } from "./parts.ts";

export interface BuilderScreen {
  /** Opens it: a free build, or (for a set) its first model with booklet steps, else a free build named for it. */
  open(forSet?: { readonly set: string; readonly name: string }): void;
  close(): void;
  isOpen(): boolean;
  /** For the shots harness: what a person does with the mouse, by hand. */
  readonly api: BuilderApi;
}

export interface BuilderApi {
  /** Picks a part from the tray in a colour (as clicking them does). */
  hold(ldraw: string, colour: number): Promise<void>;
  /** Puts a part on exactly here, as core decides. */
  add(ldraw: string, colour: number, transform: Transform): Promise<{ ok: boolean; reason?: string }>;
  /** Points at a page position: the ghost shows where the part in hand would go, once worked out. */
  aim(x: number, y: number): Promise<boolean>;
  /** Clicks where it points (puts the part in hand on, or picks a part). */
  click(): void;
  turn(): void;
  /** A model point (LDraw) on the page, in CSS pixels. */
  screenOf(point: readonly [number, number, number]): { x: number; y: number };
  /** Turns the camera to the whole model. */
  frameAll(): void;
  parts(): number;
  /**
   * Builds a set step by step: its folder under data/import/ and a model key, as the booklet picker does. `reader`
   * takes its hints live from booklet-reader even where a known build would give them (to try the live ones).
   */
  booklet(set: string, model: string, options?: { readonly reader?: boolean }): Promise<boolean>;
  /** Goes to a step (0 is the first), as Back and Next do. */
  step(index: number): void;
  /** How many places glow for the part in hand (hints from a known build of the model, or live from the reader). */
  hints(): number;
  /** Where live hints from booklet-reader stand: asking, on, down, off (not allowed in .env) or other-set. */
  reader(): string | undefined;
  /** How far the model has gone up since the screen opened (LDU), to stand on parts put on underneath it. */
  lift(): number;
  /** Where the ghost of the part in hand is (an LDraw transform), if it shows green. */
  ghost(): readonly number[] | undefined;
  /** What the pointer was last on: a part (its id) or the mat, the point and the face's normal (LDraw). */
  aimed(): { part: string | undefined; point: readonly number[]; normal: readonly number[] } | undefined;
  /** How the part in hand is held: its turn (row-major 3x3). */
  heldTurn(): readonly number[] | undefined;
  /** The best-guess hint for the part in hand: the middle of its top face (LDraw), and its transform. */
  bestHint(): { top: readonly number[]; transform: readonly number[] } | undefined;
  /** The parts of the model as they stand (LDraw transforms). */
  placed(): { ldraw: string; transform: readonly number[] }[];
  /** The least move (LDU) that stands a part, placed as given, on the mat's studs; none if no small move does. */
  matOffset(ldraw: string, transform: Transform): Promise<[number, number, number] | undefined>;
  /** A part's box where it would stand (LDraw), once its shape is loaded. */
  boxOf(ldraw: string, transform: readonly number[]): Promise<[readonly number[], readonly number[]] | undefined>;
  /** Where each glow is (LDraw transforms), best guess first. */
  hintList(): (readonly number[])[];
  /** Turns the glowing hints on or off, as the Hints button does. */
  setHints(on: boolean): void;
  /** How the model is turned in the hands (row-major, LDraw): upright is the identity. */
  modelTurn(): readonly number[];
  /** The booklet's pieces built apart (step indices each), and which the step on screen is building apart. */
  pieces(): { all: number[][]; apart: number[] | undefined };
  /** Picks up the piece a part is in, as Shift+M does. */
  pickUpPiece(part: string): void;
  /**
   * The piece in hand: its parts' IDs, how many places glow for it, where its ghost puts its parts (LDraw transforms,
   * in the order of `ids`) if it shows green, and the middle of the top of the best glow.
   */
  carried():
    | {
        ids: string[];
        hints: number;
        ghost: (readonly number[])[] | undefined;
        glowTop: readonly number[] | undefined;
        /** Where the places found at the pointer last put the piece's first part. */
        places: (readonly number[])[];
        /** Why it has no glow, if it hasn't. */
        hintWhy: string;
      }
    | undefined;
  /** Builds the piece the step on screen is in apart (true) or on the model. */
  setApart(isApart: boolean): void;
  /** The room on the mat beside the model where a piece is built apart: its corner (LDraw x, z) and size. */
  apartRoom(): { x: number; z: number; size: number } | undefined;
  /** Where the step-by-step build is: step index, how many, and what the step still wants. */
  stepInfo(): { index: number; of: number; left: { ldraw: string; colour: number; qty: number }[] } | undefined;
  /**
   * The set's own parts the tray offers (once got): which the tray shows, and each group's parts with how many are
   * left. Undefined when the screen isn't building for a set or it has no parts list.
   */
  setTray():
    | {
        source: "set" | "bin";
        groups: { group: string; parts: { ldraw: string; colour: number; qty: number; left: number }[] }[];
      }
    | undefined;
}

export interface BuilderHooks {
  /** The screen opened (true) or closed. */
  toggled(open: boolean): void;
  /** A build was saved and baked under this model key. */
  built(key: string): void;
}

const CSS = `
.builder { position:fixed; inset:0; z-index:30; background:#dfe9ee; font-family:var(--body); color:var(--ink); }
.builder[hidden], .builder [hidden] { display:none !important; }
.builder canvas { position:absolute; inset:0; width:100%; height:100%; display:block; touch-action:none; }
.builder .tray { position:absolute; top:16px; left:16px; bottom:96px; width:272px; display:flex; flex-direction:column; padding:12px; }
.builder .tray h1 { margin:0 0 8px; font:700 26px/1 var(--display); }
.builder .tabs { display:flex; flex-wrap:wrap; gap:4px; margin-bottom:8px; }
.builder .tabs button { border:1px solid var(--line); background:#fff; border-radius:999px; padding:4px 10px; font:600 13px var(--body); cursor:pointer; color:var(--ink); }
.builder .tabs button[aria-pressed="true"] { background:var(--accent); border-color:var(--accent); color:#fff; }
.builder .bin { flex:1; overflow:auto; display:grid; grid-template-columns:repeat(3, 1fr); gap:6px; align-content:start; }
.builder .bin button { border:2px solid transparent; border-radius:10px; background:#fff; padding:4px 2px 6px; cursor:pointer;
  display:flex; flex-direction:column; align-items:center; gap:2px; font:600 12px/1.15 var(--body); color:var(--ink); }
.builder .bin button:hover { border-color:#b9d9d3; }
.builder .bin button[aria-pressed="true"] { border-color:var(--accent); background:#e6f3f1; }
.builder .bin img { width:72px; height:72px; }
.builder .colours { position:absolute; left:16px; right:16px; bottom:16px; height:64px; display:flex; align-items:center; gap:8px; padding:0 12px; }
.builder .colours button { width:38px; height:38px; border-radius:50%; border:3px solid #fff; box-shadow:0 0 0 1px var(--line); cursor:pointer; flex:none; }
.builder .colours button[aria-pressed="true"] { box-shadow:0 0 0 3px var(--accent); transform:scale(1.08); }
.builder .colours .say { margin-left:auto; font:600 14px var(--body); color:var(--quiet); text-align:right; max-width:42%; }
.builder .bar { position:absolute; top:16px; right:16px; display:flex; gap:6px; padding:6px; align-items:center; }
.builder .bar input { font:600 16px var(--body); border:1px solid var(--line); border-radius:8px; padding:6px 10px; width:180px; color:var(--ink); }
.builder .bar button { height:36px; }
.builder .count { position:absolute; top:72px; right:16px; padding:6px 12px; font:600 13px var(--body); color:var(--quiet); }
.builder .keys { position:absolute; right:16px; bottom:92px; display:flex; gap:10px; padding:8px 12px; font:600 13px var(--body); color:var(--quiet); }
.builder .keys kbd { font:700 12px var(--body); color:var(--ink); background:#fff; border:1px solid var(--line); border-bottom-width:2px; border-radius:5px; padding:1px 6px; margin-right:4px; }
.builder .book { width:100%; margin-bottom:8px; font:600 14px var(--body); border:1px solid var(--line); border-radius:8px; padding:6px 8px; color:var(--ink); background:#fff; }
.builder .step { display:flex; align-items:center; gap:6px; margin-bottom:8px; }
.builder .step strong { font:700 20px/1.1 var(--display); flex:1; }
.builder .step small { display:block; font:600 12px var(--body); color:var(--quiet); }
.builder .step button { height:34px; min-width:40px; }
.builder .step button.ready { background:var(--accent); border-color:var(--accent); color:#fff; }
.builder .bin .qty { font:700 13px var(--body); color:var(--accent); }
.builder .bin button.used { opacity:0.45; }
.builder .bin button.used .qty { color:var(--quiet); }
.builder .bin button .name { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; max-width:100%; }
.builder .source { margin-bottom:6px; }
.builder .source button { font-size:12px; padding:3px 9px; }
.builder .bin .done { grid-column:1 / -1; text-align:center; padding:16px 8px; font:600 15px/1.3 var(--body); }
.builder .bin .done button { margin:10px auto 0; height:40px; padding:0 18px; display:inline-flex; flex-direction:row;
  background:var(--accent); border-color:var(--accent); color:#fff; font:700 15px var(--body); }
.builder .bin .note { grid-column:1 / -1; font:600 12px/1.3 var(--body); color:var(--quiet); padding:4px 2px; }
.builder .bin .note.piece { font-size:13px; color:var(--ink); background:#fff7dd; border-radius:8px; padding:8px 10px; margin-bottom:4px; }
.builder .bin button.link { display:inline; border:0; background:none; padding:0; color:var(--accent); font:700 13px var(--body);
  text-decoration:underline; cursor:pointer; }
.builder .bin .note.maybe { font-size:13px; color:var(--ink); padding-top:8px; }
.builder .page { position:absolute; top:116px; right:16px; width:min(36vw, 560px); padding:8px; }
.builder .page[hidden] { display:none; }
.builder .page .sheet { position:relative; line-height:0; }
.builder .page img { width:100%; border-radius:6px; background:#fff; }
.builder .page .here { position:absolute; width:44px; height:44px; margin:-22px 0 0 -22px; border:3px solid var(--accent); border-radius:50%; box-shadow:0 0 0 3px #fff8; pointer-events:none; }
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

const button = (className: string, text: string, onClick: () => void): HTMLButtonElement => {
  const b = el("button", className, text);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
};

/** "free-2026-10-28-101502" for now. */
function freeKey(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `free-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

const MAT_TILE = 80; // LDU: the mat is searched a tile of 4 by 4 studs at a time (as core cuts it)
const MAT_HALF = 480;
const DRAG = 6; // px a press moves before it is a drag
const STUD_BAND = 4.5; // LDU: the height of a part's top studs (and a little): pointing at one is pointing at the top
const keysHelp = "R turns it, T tilts it, F turns it over, Q and E change where you hold it.";
/** The keys for the part in hand, always on screen while one is held. */
const KEYS: readonly [string, string][] = [
  ["R", "turn"],
  ["T", "tilt"],
  ["F", "flip"],
  ["Q E", "hold by"],
  ["← → ↑ ↓", "move a stud"],
  ["V", "turn model over"],
  ["⇧M", "pick up a piece"],
  ["Esc", "put back"],
];
/** The model turned in the hands, LDraw (row-major): over (about the left-right axis), or onto its side. */
const TURNED_OVER: M3 = [1, 0, 0, 0, -1, 0, 0, 0, -1];
const ON_ITS_SIDE: M3 = [0, -1, 0, 1, 0, 0, 0, 0, 1];
const LIFTED = 40; // LDU: how far above the mat a model turned in the hands shows
const STUD = 20; // LDU: how far an arrow key moves the part in hand
const at3 = (m: M3, i: number): number => m[i] ?? 0;
const mul3 = (a: M3, b: M3): M3 =>
  [0, 1, 2]
    .flatMap((i) =>
      [0, 1, 2].map(
        (j) => at3(a, i * 3) * at3(b, j) + at3(a, i * 3 + 1) * at3(b, 3 + j) + at3(a, i * 3 + 2) * at3(b, 6 + j),
      ),
    )
    // Whole where near whole (quarter turns); a part at 45 degrees keeps its turn.
    .map((v) => (Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) + 0 : v)) as unknown as M3;
const transpose3 = (a: M3): M3 => [0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => at3(a, i)) as unknown as M3;
const SMALL_MODEL = 8; // parts: search the whole model at once below this (else near the part pointed at)
/** What is in hand when a whole piece is (not a part from the tray). */
const PIECE = "brickleton:piece";
const APART_GAP = 60; // LDU: a piece is built this far from the model, on the mat beside it
const APART_SIZE = 200; // LDU: the room it's given there

export function createBuilderScreen(colours: ColourNames, hooks: BuilderHooks): BuilderScreen {
  const style = el("style");
  style.textContent = CSS;
  document.head.append(style);
  const root = el("div", "builder");
  root.hidden = true;
  document.body.append(root);

  // ---- parts, colours and placement ---------------------------------------------------------------------------
  const meshes = new Map<string, PartMesh | undefined>();
  const loading = new Map<string, Promise<PartMesh | undefined>>();
  const loadPart = (id: string): Promise<PartMesh | undefined> => {
    let p = loading.get(id);
    if (p === undefined) {
      p = fetch(`/local-data/parts/${encodeURIComponent(id)}.bkpm`)
        .then(async (r) => (r.ok ? decodePartMesh(await r.arrayBuffer()) : undefined))
        .catch(() => undefined)
        .then((mesh) => {
          meshes.set(id, mesh);
          return mesh;
        });
      loading.set(id, p);
    }
    return p;
  };
  let table: ColourTable = { rgba: new Map(), edge: new Map() };
  const tableLoaded = fetch("/local-data/ldconfig")
    .then((r) => (r.ok ? r.text() : ""))
    .then((text) => {
      table = parseColourTable(text);
    })
    .catch(() => undefined);
  const fitter = new Fitter(
    withGround((id) => {
      const mesh = meshes.get(id);
      return mesh === undefined ? undefined : { connectors: mesh.connectors, triangles: mesh.fit ?? [] };
    }),
  );
  /** One part's mesh where it stands, in the bake's form. */
  const meshFor = (part: Pick<Part, "ldraw" | "colour" | "transform">): BakedMeshData =>
    packParts([{ id: "p", ...part }], (id) => meshes.get(id)?.lods[0], table).mesh;

  // Two workers: one searches where the part in hand can go (slow on a big model), the other ranks the hints (quick), so
  // the glows never wait behind a search.
  type Kind = "spots" | "hints";
  const workers: Partial<Record<Kind, Worker>> = {};
  let nextRequest = 1;
  // A reply, or undefined when the question was dropped before it was answered (the worker was stopped).
  const waiting = new Map<number, { kind: Kind; resolve: (reply: SpotReply | HintReply | undefined) => void }>();
  const workerFor = (kind: Kind): Worker => {
    let w = workers[kind];
    if (w === undefined) {
      w = new Worker(new URL("./fit-worker.ts", import.meta.url), { type: "module" });
      w.onmessage = (event: MessageEvent<SpotReply | HintReply>) => {
        waiting.get(event.data.id)?.resolve(event.data);
        waiting.delete(event.data.id);
      };
      workers[kind] = w;
    }
    return w;
  };
  const ask = (
    request: Omit<SpotRequest, "id"> | Omit<HintRequest, "id"> | Omit<ReaderHintRequest, "id">,
  ): Promise<SpotReply | HintReply | undefined> => {
    const id = nextRequest++;
    const lane: Kind = request.kind === "spots" ? "spots" : "hints";
    const w = workerFor(lane);
    return new Promise((resolve) => {
      waiting.set(id, { kind: lane, resolve });
      w.postMessage({ ...request, id });
    });
  };
  /**
   * The model changed: what the workers were still working out was for the model as it was. One busy on a search is
   * stopped there and then (and a new one started when next asked), so the next answer never waits behind stale ones;
   * one with nothing in hand is told to drop what's queued.
   */
  const dropStale = (): void => {
    for (const kind of ["spots", "hints"] as const) {
      const w = workers[kind];
      if (w === undefined) continue;
      const stale = [...waiting].filter(([, x]) => x.kind === kind);
      if (stale.length === 0) continue;
      w.terminate();
      delete workers[kind];
      for (const [id, x] of stale) {
        waiting.delete(id);
        x.resolve(undefined);
      }
    }
  };
  /** Where a part can go, or undefined if the search was dropped before it answered. */
  const askSpots = async (request: Omit<SpotRequest, "id" | "kind">): Promise<readonly Spot[] | undefined> => {
    const reply = await ask({ ...request, kind: "spots" });
    return reply === undefined ? undefined : "spots" in reply ? reply.spots : [];
  };

  // ---- state ----------------------------------------------------------------------------------------------------
  let view: BuildView | undefined;
  let store: Store<BuildState, BuildCommand, BuildEvent> | undefined;
  let key = "";
  let version = 0; // the model's, so cached spots are dropped when it changes
  let hand: { ldraw: string; name: string } | undefined;
  let colour = BUILD_COLOURS[0] ?? 4;
  let chosen: string | undefined;
  const undo: BuildCommand[][] = [];
  const spotCache = new Answers<readonly Spot[]>();
  let pointerNdc: { x: number; y: number } | undefined;
  /** Where the part in hand shows: where it goes (ok), or red where it can't, as held. */
  let current: { pose: Pose; ok: boolean; lift?: number; hint?: boolean; loose?: boolean } | undefined;
  /** How the part in hand is held: turned (R, T, F) and by which connection (Q, E). */
  let held: { r: M3; grab?: V3 } = { r: UPRIGHT };
  /** Whether the person has turned the part in hand (else a hint's way round is taken up). */
  let touched = false;
  /**
   * The part in hand moved on from where the pointer puts it (arrow keys, a stud at a time): by how much (LDraw), and
   * from which place (its pose key), so pointing somewhere else lets it go.
   */
  let nudge: { base: string; by: V3 } | undefined;
  /** The normal of the face last pointed at, for Q and E. */
  let lastNormal: V3 = [0, -1, 0];
  /** What the pointer was last on, for the shots harness. */
  let lastAim: { part: string | undefined; point: V3; normal: V3 } | undefined;
  /** A placed part picked up to put somewhere else: it is the part in hand, and out of the model until put down. */
  let moving: Part | undefined;
  /** How far the model has been lifted since the screen opened (LDU), to stand on parts put on underneath. */
  let liftedBy = 0;
  /** A part being dragged from the tray. */
  let dragging: { x: number; y: number; moved: boolean; take: () => void } | undefined;

  // Building a set step by step: the model's steps, which step, and the step each part was put on.
  let booklet: { set: string; model: BookletModel } | undefined;
  let stepIndex = 0;
  const putOn = new Map<PartId, number>();
  let pageShown = true;
  /** The set the screen was opened for (a crate's Build it), as Rebrickable numbers it ("60009-1"). */
  let forSetNo: string | undefined;
  /** A set's own parts (what is in its box), for the tray: being got, got, or none to be had. */
  let box: { set: string; parts: SetParts | "loading" | "none" } | undefined;
  /** Which the tray offers: the set's own parts, or the loose bin. */
  let source: "set" | "bin" = "set";
  /** The sets with booklet steps, read once a session: folder -> its models with parts. */
  let books: Map<string, readonly BookletModel[]> | undefined;
  /** A known build of the model being built, for hints: its parts, and each step's place in the build. */
  let known: { parts: readonly HintPart[]; order: readonly (readonly [string, number])[] } | undefined;
  /**
   * Live hints from booklet-reader's checker, for a model with no known build: whether it's there and may be asked,
   * and once it is, its steps for the model.
   */
  type Live =
    | { readonly state: "asking" | "down" | "off" | "other-set" }
    | { readonly state: "on"; readonly steps: readonly CheckerStep[] };
  let live: Live | undefined;
  /** The hints for the part in hand, by what they were worked out for. */
  let hints: { key: string; list: readonly Hint[] | "pending" } | undefined;
  /** Whether the places the part in hand goes glow (the Hints button): off, it's built from the page alone. */
  let hintsOn = true;
  /** The booklet model's pieces built apart (step indices each), worked out when it's chosen. */
  let pieces: number[][] = [];
  /** The pieces (by their first step) the person chose to build right on the model instead. */
  const onModel = new Set<number>();
  /**
   * A piece picked up whole: its parts' IDs, the parts as they were, and in the piece's own frame (`local`, its parts
   * less `origin`), and where a known build has it go.
   */
  let carrying: { ids: PartId[]; was: Part[]; local: FitPart[]; origin: V3; hints: Pose[] } | undefined;
  /** The model turned in the hands (V over, Shift+V onto its side) to reach its underside: how it shows. */
  let turnedBy: { way: "over" | "side"; r: M3; t: V3 } | undefined;
  const viewR = (): M3 => turnedBy?.r ?? UPRIGHT;

  const model = (): readonly Part[] => store?.state.assembly.parts ?? [];
  const step = (): BookletStep | undefined => booklet?.model.steps[stepIndex];
  /** The steps of the piece built apart that the step on screen (or `index`) is in, if it's in one. */
  const pieceSteps = (index = stepIndex): number[] | undefined => pieces.find((g) => g.includes(index));
  /** The steps on screen as one: a piece's steps all together, else the step. */
  const stepsNow = (): number[] => pieceSteps() ?? [stepIndex];
  /** The parts put on on a piece's steps. */
  const partsOf = (steps: readonly number[]): Part[] =>
    model().filter((p) => steps.includes(putOn.get(p.id) ?? Number.NaN));
  /**
   * A piece's parts still beside the model, as the pieces they make (a booklet's "2x" piece is two): those not
   * touching a part of the model (they were built well apart from it, so touching it is being on it). Worked out once
   * per state of the model.
   */
  const apartNow = new WeakMap<object, Map<number, Part[][]>>();
  const stillApart = (steps: readonly number[]): Part[][] => {
    const assembly = store?.state.assembly;
    if (assembly === undefined) return [];
    let known = apartNow.get(assembly);
    if (known === undefined) {
      known = new Map();
      apartNow.set(assembly, known);
    }
    const first = steps[0] ?? -1;
    const was = known.get(first);
    if (was !== undefined) return was;
    const mine = partsOf(steps);
    const ids = new Set(mine.map((p) => p.id));
    const rest = assembly.parts.filter((p) => !ids.has(p.id)).map(fitPartOf);
    const touches = (p: Part): boolean => {
      const [lo, hi] = fitter.bounds(fitPartOf(p));
      return fitter.nearby(rest, lo, hi, 1).length > 0;
    };
    const left = rest.length === 0 ? [] : clustersOf(fitter, mine).filter((c) => !c.some(touches));
    known.set(first, left);
    return left;
  };
  /** Whether a piece is on the model: it has parts, and none of them is still beside the model. */
  const isOn = (steps: readonly number[]): boolean => partsOf(steps).length > 0 && stillApart(steps).length === 0;
  /** The piece being built apart, if the step on screen is one's and it's not on the model yet: its steps. */
  const apart = (): number[] | undefined => {
    const g = pieceSteps();
    return g === undefined || onModel.has(g[0] ?? -1) || isOn(g) ? undefined : g;
  };
  /** What the step on screen still wants (core's stepNeeds), the known build's parts on it ranking the candidates. */
  const needsOnStep = (): ReturnType<typeof stepNeeds> => {
    const s = step();
    if (s === undefined || booklet === undefined) return { left: [], unknown: 0, maybe: [] };
    const steps = stepsNow();
    const ids = new Set(steps.map((i) => booklet?.model.steps[i]?.id));
    return stepNeeds(
      asOneStep(booklet.model, steps) ?? s,
      partsOf(steps),
      known?.parts.filter((p) => ids.has(p.step)),
    );
  };
  const leftOnStep = (): StepPart[] => needsOnStep().left;
  /**
   * The parts the part in hand can go on: building a piece apart, that piece's; holding a piece, the rest of the
   * model; else the model (less a part picked up).
   */
  const working = (): Part[] => {
    if (carrying !== undefined) return model().filter((p) => !carrying?.ids.includes(p.id));
    const g = apart();
    return (g === undefined ? model() : partsOf(g)).filter((p) => p.id !== moving?.id);
  };
  const fitModel = (): FitPart[] => working().map(fitPartOf);

  // ---- the screen -------------------------------------------------------------------------------------------------
  const canvas = el("canvas");
  const tray = el("div", "panel tray");
  tray.append(el("h1", "", "Build"));
  const bookSelect = el("select", "book");
  bookSelect.setAttribute("aria-label", "What to build");
  bookSelect.addEventListener("change", () => {
    const [set, key] = bookSelect.value.split("/");
    void chooseBooklet(set ?? "", key ?? "");
  });
  const stepBar = el("div", "step");
  const sourceRow = el("div", "tabs source");
  const tabs = el("div", "tabs");
  const bin = el("div", "bin");
  /** Where live hints from the booklet reader stand, for a model nobody has built yet. */
  const liveNote = el("div", "note live");
  tray.append(bookSelect, stepBar, liveNote, sourceRow, tabs, bin);
  const pagePanel = el("div", "panel page");
  const sheet = el("div", "sheet");
  const pageImg = el("img");
  pageImg.alt = "The booklet page for this step";
  const here = el("div", "here");
  sheet.append(pageImg, here);
  pagePanel.append(sheet);
  const palette = el("div", "panel colours");
  const say = el("span", "say");
  const bar = el("div", "panel bar");
  const nameInput = el("input");
  nameInput.value = "My build";
  nameInput.maxLength = 60;
  nameInput.setAttribute("aria-label", "Name");
  const count = el("div", "panel count");
  const keys = el("div", "panel keys");
  keys.append(
    ...KEYS.map(([k, what]) => {
      const item = el("span");
      item.append(el("kbd", "", k), what);
      return item;
    }),
  );
  keys.hidden = true;
  root.append(canvas, tray, palette, bar, count, keys, pagePanel);

  const THIS_STEP = "This step";
  let group = LOOSE_BIN[0]?.name ?? "";
  const thumbs = new Map<string, string>();
  /** A tray button for a part, its picture in `code`, picked in that colour when `fixed`. */
  const partButton = (ldraw: string, name: string, code: number, fixed: boolean, qty?: number): HTMLButtonElement => {
    const b = button("", "", () => {
      if (fixed && hand?.ldraw === ldraw && colour !== code) {
        // The same part in another colour: keep it in hand, change its colour.
        colour = code;
        drawPalette();
        drawBin();
        refreshGhost();
        return;
      }
      if (fixed) {
        colour = code;
        drawPalette();
      }
      pick(ldraw, name);
    });
    b.title = name;
    b.setAttribute("data-ldraw", ldraw);
    if (fixed) b.setAttribute("data-colour", String(code));
    b.setAttribute("aria-pressed", String(hand?.ldraw === ldraw && (!fixed || colour === code)));
    // Dragged out of the tray, it is in hand (as a click puts it), and letting go on the model puts it on.
    b.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || b.disabled) return;
      if (b.hasPointerCapture(event.pointerId)) b.releasePointerCapture(event.pointerId);
      const take = (): void => {
        if (fixed) {
          colour = code;
          drawPalette();
        }
        if (hand?.ldraw !== ldraw) pick(ldraw, name);
        else drawBin();
      };
      dropped = false;
      dragging = { x: event.clientX, y: event.clientY, moved: false, take };
    });
    b.addEventListener(
      "click",
      (event) => {
        if (event.detail === 0 || !dropped) return;
        dropped = false;
        event.stopImmediatePropagation();
      },
      { capture: true },
    );
    const img = el("img");
    img.alt = "";
    img.draggable = false;
    const k = `${ldraw}|${code}`;
    const thumb = thumbs.get(k);
    if (thumb !== undefined) img.src = thumb;
    b.append(img, el("span", "name", name));
    if (qty !== undefined) b.append(el("span", "qty", `× ${qty}`));
    void loadPart(ldraw).then((mesh) => {
      if (mesh === undefined) {
        b.disabled = true;
        b.title = `${name}: not in the part cache (pnpm builder-parts)`;
        return;
      }
      if (!thumbs.has(k) && view !== undefined) {
        thumbs.set(k, view.thumbnail(meshFor({ ldraw, colour: code, transform: IDENTITY_T }), 144));
      }
      img.src = thumbs.get(k) ?? "";
    });
    return b;
  };
  const drawStepBin = (): void => {
    const s = step();
    if (s === undefined || booklet === undefined) return;
    const needs = needsOnStep();
    const partOf = (p: StepPart, qty?: number): HTMLButtonElement =>
      partButton(p.ldraw, colours[String(p.colour)]?.name ?? p.ldraw, p.colour, true, qty);
    const items: HTMLElement[] = [];
    const g = pieceSteps();
    if (g !== undefined) items.push(...pieceNote(g, needs.left.length === 0 && needs.unknown === 0));
    items.push(...needs.left.map((p) => partOf(p, p.qty)));
    if (needs.unknown > 0 && needs.maybe.length > 0) {
      items.push(
        el(
          "div",
          "note maybe",
          needs.unknown === 1
            ? "Couldn't read one piece: it's probably one of these."
            : `Couldn't read ${needs.unknown} pieces: they're probably among these.`,
        ),
        ...needs.maybe.map((p) => partOf(p)),
      );
    } else if (needs.unknown > 0) {
      items.push(
        el(
          "div",
          "note",
          needs.unknown === 1
            ? "One piece on this step wasn't read: look on the page and find it in the other trays."
            : `${needs.unknown} pieces on this step weren't read: look on the page and find them in the other trays.`,
        ),
      );
    }
    if (needs.left.length === 0 && !(g !== undefined && apart() !== undefined && partsOf(g).length > 0)) {
      const done = el(
        "div",
        "done",
        needs.unknown > 0 ? "" : s.parts.length === 0 && s.unknown === 0 ? "Nothing to add on this step." : "All in. ",
      );
      if (stepIndex + 1 < booklet.model.steps.length) {
        done.append(
          el("br"),
          button(needs.unknown > 0 ? "" : "act", "Next step", () => goToStep(stepIndex + 1)),
        );
      } else done.append(el("br"), el("span", "", "That was the last step: press Done."));
      items.push(done);
    }
    bin.replaceChildren(...items);
  };
  /** What the tray says on a piece's steps: where it's built, and once built, putting it on. */
  const pieceNote = (g: readonly number[], built: boolean): HTMLElement[] => {
    const first = g[0] ?? 0;
    const there = partsOf(g).length > 0;
    if (onModel.has(first)) {
      const note = el("div", "note piece", "The booklet builds this piece apart. You're building it on the model. ");
      if (!there) note.append(button("link", "Build it apart", () => setApart(first, true)));
      return [note];
    }
    if (isOn(g)) return [el("div", "note piece", "Your piece is on the model.")];
    if (carrying !== undefined && there && carrying.ids.includes(partsOf(g)[0]?.id ?? "")) {
      const held = el(
        "div",
        "done",
        carrying.hints.length > 0 && hintsOn
          ? "Your piece is in your hand: put it on where it glows."
          : "Your piece is in your hand: put it on the model where the page shows. R, T and F turn it.",
      );
      held.append(
        el("br"),
        button("quiet", "Put it down", () => {
          putBack();
          drawBin();
          tell(helpText());
        }),
      );
      return [held];
    }
    if (built && there) {
      const done = el("div", "done", "Your piece is built. Now put it on the model.");
      done.append(
        el("br"),
        button("act", "Pick up the piece", () => pickUpNext(g)),
      );
      return [done];
    }
    const note = el(
      "div",
      "note piece",
      there
        ? `Build this piece here, apart from the model, as the page shows. It goes on the model once it's built. ${
            g.some((i) => i > stepIndex && booklet?.model.steps[i]?.page !== step()?.page)
              ? "The rest of it is on the next page: › turns to it. "
              : ""
          }`
        : "The booklet builds this piece apart: put its first part on the mat beside the model. ",
    );
    // Built as the page shows though the tray isn't empty (the reader misread a part): it can go on all the same.
    if (there) note.append(button("link", "It's built: pick it up", () => pickUpNext(g)));
    else note.append(button("link", "Build it on the model", () => setApart(first, false)));
    return [note];
  };
  /** Builds the piece whose first step is `first` apart (or on the model). */
  function setApart(first: number, isApart: boolean): void {
    if (isApart) onModel.delete(first);
    else onModel.add(first);
    current = undefined;
    hints = undefined;
    spotCache.clear();
    if (isApart && turnedBy !== undefined) turnOver(turnedBy.way);
    if (isApart) frameApart();
    else api.frameAll();
    drawStep();
    drawBin();
    refreshGhost();
    tell(helpText());
  }
  /** The camera to the room on the mat beside the model where a piece is built apart. */
  function frameApart(): void {
    const room = roomNow();
    if (room === undefined || view === undefined) return;
    view.frame([room.x, -APART_SIZE / 4, room.z], [room.x + APART_SIZE, 0, room.z + APART_SIZE]);
  }
  /** The room beside the model for the piece on screen, if there's a model to be beside. */
  const roomNow = (): { x: number; z: number; size: number } | undefined => {
    const g = pieceSteps();
    const rest = model().filter((p) => g === undefined || !g.includes(putOn.get(p.id) ?? Number.NaN));
    if (rest.length === 0) return undefined;
    const [lo, hi] = boxOf(fitter, rest.map(fitPartOf));
    const [x, z] = apartAt(lo, hi);
    return { x, z, size: APART_SIZE };
  };
  /**
   * The corner of the room beside the model (LDraw x, z): past its right end, its left, its back or its front,
   * whichever the mat has room for first; else where the mat has most room, kept on the mat.
   */
  const apartAt = (lo: V3, hi: V3): [number, number] => {
    const midX = (lo[0] + hi[0]) / 2 - APART_SIZE / 2;
    const midZ = (lo[2] + hi[2]) / 2 - APART_SIZE / 2;
    const sides: [number, number, number][] = [
      [hi[0] + APART_GAP, midZ, MAT_HALF - hi[0]],
      [lo[0] - APART_GAP - APART_SIZE, midZ, lo[0] + MAT_HALF],
      [midX, hi[2] + APART_GAP, MAT_HALF - hi[2]],
      [midX, lo[2] - APART_GAP - APART_SIZE, lo[2] + MAT_HALF],
    ];
    const fits = sides.find(([, , room]) => room >= APART_GAP + APART_SIZE);
    const [x, z] = fits ?? sides.reduce((a, b) => (b[2] > a[2] ? b : a));
    const keep = (v: number): number => Math.max(-MAT_HALF + 20, Math.min(MAT_HALF - APART_SIZE - 20, v));
    return [keep(x), keep(z)];
  };
  /** The set whose own parts the tray offers: the one the screen was opened for, else the booklet's. */
  const boxSet = (): string | undefined =>
    forSetNo ?? (booklet === undefined ? undefined : /-\d+$/.test(booklet.set) ? booklet.set : `${booklet.set}-1`);
  /** Gets a set's own parts: its file if pnpm set-parts (or a stand-in) wrote one, else asks the dev server to. */
  const loadBox = async (set: string): Promise<void> => {
    box = { set, parts: "loading" };
    const url = `/local-data/sets/${encodeURIComponent(set)}.parts.json`;
    const read = (): Promise<unknown> =>
      fetch(url)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    let json = await read();
    if (json === null) {
      await fetch(`/local-api/set-parts/${encodeURIComponent(set)}`, { method: "POST" }).catch(() => undefined);
      json = await read();
    }
    const parsed = parseSetParts(json);
    if (box?.set !== set) return; // another set meanwhile
    box = { set, parts: parsed.ok && parsed.parts.parts.length > 0 ? parsed.parts : "none" };
    drawBin();
  };
  /** What the tray offers now: the set's parts when there are some (or they're coming), else the loose bin. */
  const traySource = (): "set" | "bin" => {
    const set = boxSet();
    return source === "set" && set !== undefined && box?.set === set && box.parts !== "none" ? "set" : "bin";
  };
  const drawBin = (): void => {
    const set = boxSet();
    if (set !== undefined && box?.set !== set) void loadBox(set);
    const got = set !== undefined && box?.set === set ? box.parts : "none";
    sourceRow.hidden = got === "none";
    if (got !== "none") {
      const missing = got === "loading" ? 0 : got.missing;
      const choice = (name: string, value: "set" | "bin", title: string): HTMLButtonElement => {
        const b = button("", name, () => {
          source = value;
          drawBin();
        });
        b.title = title;
        b.setAttribute("aria-pressed", String(traySource() === value));
        return b;
      };
      sourceRow.replaceChildren(
        choice(
          "This set's parts",
          "set",
          `What is in ${set ?? "the set"}'s box, with how many are left${missing > 0 ? ` (${missing} piece${missing === 1 ? "" : "s"} the game can't offer)` : ""}`,
        ),
        choice("Loose bin", "bin", "Everyday bricks in any colour"),
      );
    }
    const fromSet = traySource() === "set";
    const left = fromSet && got !== "none" && got !== "loading" ? setPartsLeft(got, model()) : [];
    const names = fromSet ? left.map((g) => g.group as string) : LOOSE_BIN.map((g) => g.name);
    const groups = booklet === undefined ? names : [THIS_STEP, ...names];
    if (!groups.includes(group)) group = groups[0] ?? "";
    tabs.replaceChildren(
      ...groups.map((name) => {
        const b = button("", name, () => {
          group = name;
          drawBin();
        });
        b.setAttribute("aria-pressed", String(name === group));
        return b;
      }),
    );
    if (group === THIS_STEP) {
      drawStepBin();
      return;
    }
    if (fromSet && got === "loading") {
      bin.replaceChildren(el("div", "note", "Getting the set's parts…"));
      return;
    }
    if (fromSet) {
      const parts = left.find((g) => g.group === group)?.parts ?? [];
      bin.replaceChildren(
        ...parts.map((p) => {
          // Rebrickable's names are long: the tray shows them without their [notes], the whole name on hover.
          const short = p.name.replace(/\s*[[(][^\])]*[\])]/g, "").trim() || p.name;
          const b = partButton(p.ldraw, short, p.colour, true, p.left);
          const colourName = colours[String(p.colour)]?.name;
          b.title = `${p.name}${colourName === undefined ? "" : `, ${colourName}`}: ${p.left} of ${p.qty} left`;
          if (p.left === 0) {
            b.classList.add("used");
            b.title = `${p.name}: all ${p.qty} used (Undo or take one off to use it again)`;
            b.disabled = true;
          }
          return b;
        }),
      );
      return;
    }
    const parts = LOOSE_BIN.find((g) => g.name === group)?.parts ?? [];
    bin.replaceChildren(...parts.map((p) => partButton(p.ldraw, p.name, colour, false)));
  };
  /** The model in the middle of the space the tray and the page leave free, not behind them. */
  const centreView = (): void => {
    const camera = view?.viewport.camera;
    if (camera === undefined) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const left = tray.getBoundingClientRect().right;
    const right = pagePanel.hidden ? w - 16 : pagePanel.getBoundingClientRect().left;
    const shift = Math.round((left + right) / 2 - w / 2);
    if (shift === 0 || w === 0) camera.clearViewOffset();
    else camera.setViewOffset(w, h, -shift, 0, w, h);
    camera.updateProjectionMatrix();
  };
  window.addEventListener("resize", () => requestAnimationFrame(centreView));
  /** The step header and the booklet page, for building a set; hidden for a free build. */
  const drawStep = (): void => {
    const s = step();
    stepBar.hidden = booklet === undefined || s === undefined;
    pagePanel.hidden = booklet === undefined || s?.page == null || !pageShown;
    pageButton.hidden = booklet === undefined;
    hintsButton.hidden = booklet === undefined || (known === undefined && live?.state !== "on");
    drawLiveNote();
    fadeModel();
    pageButton.textContent = pageShown ? "Hide page" : "Page";
    centreView();
    if (booklet === undefined || s === undefined) return;
    const of = booklet.model.steps.length;
    const title = el("strong", "", `Step ${stepIndex + 1} of ${of}`);
    const g = pieceSteps();
    const main = g === undefined ? undefined : booklet.model.steps[g[0] ?? 0];
    title.append(
      el(
        "small",
        "",
        main === undefined
          ? `Booklet step ${s.number}`
          : s === main
            ? `Booklet step ${s.number}: a piece built apart`
            : `Booklet step ${main.number}, its piece: step ${s.number}`,
      ),
    );
    const back = button("quiet", "‹", () => goToStep(pageTurn(-1)));
    back.title = g === undefined ? "Back a step" : "Back a page";
    back.disabled = stepIndex === 0;
    const next = button(leftOnStep().length === 0 ? "quiet ready" : "quiet", "›", () => goToStep(pageTurn(1)));
    next.title = g === undefined ? "Next step" : "Next page";
    next.disabled = stepIndex + 1 >= of;
    stepBar.replaceChildren(title, back, next);
    if (s.page != null) {
      const src = `/local-data/import/${encodeURIComponent(booklet.set)}/pages/${encodeURIComponent(s.page)}`;
      if (pageImg.getAttribute("src") !== src) pageImg.src = src;
    }
    here.hidden = s.at === null;
    if (s.at !== null) {
      here.style.left = `${s.at[0] * 100}%`;
      here.style.top = `${s.at[1] * 100}%`;
    }
  };
  /**
   * The step Next (1) or Back (-1) goes to. In a piece, a page at a time: its steps on one page have no parts of their
   * own (the tray holds the whole piece's), so stepping through them only moves the ring on the same page.
   */
  function pageTurn(by: 1 | -1): number {
    const g = pieceSteps();
    const steps = booklet?.model.steps ?? [];
    const pageOf = (i: number): string | null | undefined => steps[i]?.page;
    if (g === undefined) return stepIndex + by;
    let i = stepIndex + by;
    while (g.includes(i) && pageOf(i) === pageOf(stepIndex)) i += by;
    // Back onto an earlier page of the piece: its first step there.
    if (by < 0) while (g.includes(i - 1) && pageOf(i - 1) === pageOf(i)) i--;
    return i;
  }
  function goToStep(index: number): void {
    if (booklet === undefined) return;
    const was = pieceSteps();
    if (carrying !== undefined) putBack();
    // A piece already on the model: its other steps have nothing left to do, so Next and Back step over them.
    const target = pieceSteps(index);
    if (target !== undefined && target !== was && isOn(target)) {
      index = index > stepIndex ? (target.at(-1) ?? index) + 1 : (target[0] ?? index);
    } else if (was !== undefined && target === was && isOn(was) && index > stepIndex) {
      index = (was.at(-1) ?? index) + 1;
    }
    stepIndex = Math.max(0, Math.min(booklet.model.steps.length - 1, index));
    const g = apart();
    // Into a piece built apart: the camera goes to the room beside the model, or to the piece if it's begun. Out of
    // one, back to the model.
    if (g !== undefined && g !== was) {
      // A piece starts on the mat, so a model turned over in the hands is stood back up for it.
      if (turnedBy !== undefined) turnOver(turnedBy.way);
      const begun = partsOf(g);
      if (begun.length > 0) view?.frame(...boxOf(fitter, begun.map(fitPartOf)));
      else frameApart();
    } else if (g === undefined && was !== undefined && was !== pieceSteps()) api.frameAll();
    group = THIS_STEP;
    if (hand !== undefined) pick(hand.ldraw, hand.name);
    drawStep();
    drawBin();
    tell(helpText());
  }
  /** The picker: a free build, or a model of a set with booklet steps. Fixed once a part is on. */
  const drawBooks = (): void => {
    const options: HTMLOptionElement[] = [
      new Option(forSetNo === undefined ? "Free build (the loose bin)" : "Free build from the set's parts", "/"),
    ];
    for (const [set, models] of books ?? []) {
      const book = models.length > 1;
      models.forEach((m) => {
        const n = m.steps.length;
        const label = `${set}${book ? ` · ${m.key.replace(/^b(\d+)m(\d+)$/, "booklet $1, model $2")}` : ""} · ${n} steps`;
        options.push(new Option(label, `${set}/${m.key}`));
      });
    }
    bookSelect.replaceChildren(...options);
    bookSelect.value = booklet === undefined ? "/" : `${booklet.set}/${booklet.model.key}`;
    bookSelect.disabled = model().length > 0;
    bookSelect.title = bookSelect.disabled ? "Start a new build to change what you build" : "";
  };
  const loadBooks = async (): Promise<void> => {
    if (books !== undefined) return;
    const found = new Map<string, readonly BookletModel[]>();
    const listed = (await fetch("/local-api/booklets")
      .then((r) => (r.ok ? r.json() : { sets: [] }))
      .catch(() => ({ sets: [] }))) as { sets?: string[] };
    for (const set of listed.sets ?? []) {
      const read = parseBookletSteps(
        await fetch(`/local-data/import/${encodeURIComponent(set)}/steps.json`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      );
      if (!read.ok) continue;
      const models = read.steps.models.filter((m) => m.steps.some((st) => st.parts.length > 0));
      if (models.length > 0) found.set(set, models);
    }
    books = found;
  };
  let pickedName = "";
  /** What the tray says about live hints: only for a model with no known build. */
  function drawLiveNote(): void {
    const pending = live?.state === "on" && hand !== undefined && hints?.list === "pending";
    const text =
      booklet === undefined || known !== undefined || live === undefined
        ? ""
        : live.state === "asking"
          ? "Looking for the booklet reader…"
          : live.state === "down"
            ? "Hints need the booklet reader running."
            : live.state === "off"
              ? "Hints from the booklet reader are switched off (BRICKLETON_READER_HINTS in .env)."
              : live.state === "other-set"
                ? "The booklet reader has another set open, so there are no hints for this one."
                : pending
                  ? "Asking the booklet reader where it goes…"
                  : "Hints come live from the booklet reader.";
    liveNote.textContent = text;
    liveNote.hidden = text === "";
  }
  /** Asks the dev server whether the booklet reader is there and may be asked, and for its steps for the model. */
  async function connectReader(set: string, key: string): Promise<void> {
    live = { state: "asking" };
    drawLiveNote();
    const status = (await fetch("/local-api/reader/status")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)) as { live?: boolean; reachable?: boolean } | null;
    let next: Live = { state: "down" };
    if (status?.reachable === true && status.live !== true) next = { state: "off" };
    else if (status?.reachable === true) {
      const session = (await fetch(`/local-api/reader/session?model=${encodeURIComponent(key)}`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)) as { set?: unknown } | null;
      const steps = parseCheckerSteps(session);
      const same = typeof session?.set === "string" && session.set.replace(/-1$/, "") === set.replace(/-1$/, "");
      next = steps === undefined ? { state: "down" } : same ? { state: "on", steps } : { state: "other-set" };
    }
    if (booklet?.set !== set || booklet.model.key !== key) return; // chosen something else meanwhile
    live = next;
    hints = undefined;
    drawStep();
    refreshGhost();
  }
  async function chooseBooklet(set: string, key: string, options?: { readonly reader?: boolean }): Promise<boolean> {
    if (model().length > 0) return false;
    await loadBooks();
    const found = books?.get(set)?.find((m) => m.key === key);
    booklet = found === undefined ? undefined : { set, model: found };
    pieces = found === undefined ? [] : subBuilds(found);
    onModel.clear();
    stepIndex = 0;
    putOn.clear();
    known = undefined;
    hints = undefined;
    live = undefined;
    if (found !== undefined && options?.reader !== true) {
      const read = parseBookletHints(
        await fetch(`/local-data/import/${encodeURIComponent(set)}/hints.json`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      );
      const parts = read.ok ? read.hints.models.find((m) => m.key === key)?.parts : undefined;
      if (parts !== undefined && parts.length > 0) {
        known = { parts, order: found.steps.map((st, i) => [st.id, i] as const) };
      }
    }
    if (store !== undefined) {
      // A name the picker gave follows the picker; a name typed in stays.
      if (booklet !== undefined && (nameInput.value === "My build" || nameInput.value === pickedName)) {
        nameInput.value = `${set} ${booklet.model.key}`;
      } else if (booklet === undefined && nameInput.value === pickedName) nameInput.value = "My build";
      pickedName = booklet === undefined ? "" : nameInput.value;
    }
    if (found !== undefined && known === undefined) void connectReader(set, key);
    group = booklet === undefined ? "" : THIS_STEP;
    drawBooks();
    drawStep();
    drawBin();
    tell(helpText());
    return booklet !== undefined;
  }
  const drawPalette = (): void => {
    palette.replaceChildren(
      ...BUILD_COLOURS.map((code) => {
        const c = colours[String(code)];
        const b = button("", "", () => {
          colour = code;
          if (chosen !== undefined && hand === undefined) {
            const was = model().find((p) => p.id === chosen)?.colour;
            if (was !== undefined && was !== code && propose([{ kind: "recolour", part: chosen, colour: code }])) {
              undo.push([{ kind: "recolour", part: chosen, colour: was }]);
            }
          }
          drawPalette();
          drawBin();
          refreshGhost();
        });
        b.style.background = c?.hex ?? "#ccc";
        b.title = c?.name ?? String(code);
        b.setAttribute("aria-pressed", String(code === colour));
        return b;
      }),
      say,
    );
  };
  const tell = (text: string): void => {
    say.textContent = text;
  };
  const helpText = (): string =>
    hand === undefined
      ? chosen === undefined
        ? booklet !== undefined
          ? leftOnStep().length > 0
            ? "Pick a part this step needs, as the page shows. Drag to look around."
            : needsOnStep().unknown > 0
              ? "Find the piece the page shows among the tray's guesses, or go on with Next."
              : "This step is done. Next goes on to the next one."
          : model().length > 0
            ? "Pick a part from the tray, or drag a part of the model to move it. Drag the mat to look around."
            : "Pick a part from the tray. Drag to look around."
        : "Pick a colour to repaint it, M to move it, or Remove it."
      : carrying !== undefined
        ? carrying.hints.length > 0
          ? "Your piece goes where it glows: point at it and click. R turns it, T tilts it, Esc puts it back."
          : "Point where your piece goes: it lands on the face you point at, the way you hold it. Esc puts it back."
        : moving !== undefined
          ? `Put your ${hand.name} down where it shows green: click, or Esc to put it back where it was.`
          : hints !== undefined && hints.list !== "pending" && hints.list.length > 0
            ? `Your ${hand.name} goes where it glows (green is the best guess): point at it and click.`
            : working().length === 0
              ? apart() !== undefined
                ? `Point at the mat beside the model: the piece starts with your ${hand.name}. Green: click to put it down.`
                : `Point at the mat: your ${hand.name} stays the way you hold it. Green: click to put it down.`
              : `Point where it goes: it lands on the face you point at, the way you hold it. Green: click to put it on.`;
  const drawCount = (): void => {
    const n = model().length;
    count.textContent = n === 1 ? "1 part" : `${n} parts`;
    count.hidden = n === 0;
  };

  const undoButton = button("quiet", "Undo", () => {
    const step = undo.pop();
    if (step !== undefined && !propose(step)) tell("That can't be undone now.");
  });
  const removeButton = button("quiet", "Remove", () => {
    const part = model().find((p) => p.id === chosen);
    if (part === undefined) return;
    if (propose([{ kind: "remove-part", part: part.id }])) {
      undo.push([{ kind: "add-part", ldraw: part.ldraw, colour: part.colour, transform: part.transform }]);
      setChosen(undefined);
    }
  });
  const doneButton = button("act", "Done", () => void finish());
  const pageButton = button("quiet", "Hide page", () => {
    pageShown = !pageShown;
    drawStep();
  });
  const turnButton = button("quiet", "Turn over", () => turnOver("over"));
  turnButton.title = "Turn the model over to build on its underside (V; Shift+V lays it on its side)";
  const hintsButton = button("quiet", "Hints on", () => setHints(!hintsOn));
  hintsButton.title = "Show where the part in hand goes (from a build of this model made before)";
  function setHints(on: boolean): void {
    hintsOn = on;
    hintsButton.textContent = on ? "Hints on" : "Hints off";
    hintsButton.setAttribute("aria-pressed", String(on));
    if (!on) hints = undefined;
    refreshGhost();
    tell(helpText());
  }
  bar.append(
    nameInput,
    hintsButton,
    turnButton,
    pageButton,
    undoButton,
    removeButton,
    button("quiet", "Close", () => screen.close()),
    doneButton,
  );

  const drawButtons = (): void => {
    undoButton.disabled = undo.length === 0;
    removeButton.hidden = chosen === undefined;
    doneButton.disabled = model().length === 0;
  };

  // ---- changes --------------------------------------------------------------------------------------------------
  /** Proposes commands in turn; says why if one is refused. */
  function propose(commands: readonly BuildCommand[]): boolean {
    if (store === undefined) return false;
    for (const command of commands) {
      const result = store.propose(command, new Date().toISOString());
      if (!result.ok) {
        tell(result.reason);
        return false;
      }
    }
    return true;
  }

  function apply(event: BuildEvent): void {
    if (view === undefined) return;
    switch (event.type) {
      case "build.part-added":
        view.addPart(event.part.id, meshFor(event.part));
        break;
      case "build.lifted":
        // The model (or a piece built apart) went up to stand on a part put on underneath.
        liftedBy += event.by;
        for (const part of model()) {
          if (event.parts === undefined || event.parts.includes(part.id)) view.replacePart(part.id, meshFor(part));
        }
        break;
      case "build.part-removed":
        view.removePart(event.part);
        break;
      case "build.part-moved": {
        const part = model().find((p) => p.id === event.part);
        if (part !== undefined) view.addPart(part.id, meshFor(part));
        break;
      }
      case "build.part-recoloured": {
        const part = model().find((p) => p.id === event.part);
        if (part !== undefined) view.replacePart(part.id, meshFor(part));
        break;
      }
      case "build.group-moved":
        for (const m of event.moves) {
          const part = model().find((p) => p.id === m.part);
          if (part !== undefined) view.addPart(part.id, meshFor(part));
        }
        break;
      case "build.renamed":
        break;
    }
  }

  function setChosen(id: string | undefined): void {
    chosen = id;
    view?.select(id);
    drawButtons();
    tell(helpText());
  }

  function pick(ldraw: string, label: string): void {
    // A step's tray names a part by its colour: in hand, that is "your <colour> piece".
    const named =
      label === ldraw || label.endsWith(" piece") || LOOSE_BIN.some((g) => g.parts.some((p) => p.name === label));
    const name = named ? label : `${label} piece`;
    putBack();
    // Searches for the part that was in hand are no use now.
    if (hand?.ldraw !== ldraw) dropStale();
    hand = hand?.ldraw === ldraw ? undefined : { ldraw, name };
    nudge = undefined;
    setChosen(undefined);
    current = undefined;
    held = { r: UPRIGHT };
    touched = false;
    drawBin();
    tell(helpText());
    if (hand !== undefined) {
      void loadPart(ldraw).then(() => {
        if (working().length > 0 && working().length < SMALL_MODEL) void spotsFor(undefined);
        if (pointerNdc === undefined) tell(helpText());
        refreshGhost();
      });
    } else view?.showGhost(undefined);
  }

  /** Where the part in hand can stand on the mat's tile under a point (and beside the model there), cached. */
  function matSpotsFor(point: V3): readonly Spot[] | undefined {
    if (hand === undefined || Math.abs(point[0]) >= MAT_HALF || Math.abs(point[2]) >= MAT_HALF) return [];
    const tx = Math.floor((point[0] + MAT_HALF) / MAT_TILE);
    const tz = Math.floor((point[2] + MAT_HALF) / MAT_TILE);
    const cacheKey = `${version}|${moving?.id ?? ""}|${apart()?.[0] ?? ""}|${hand.ldraw}|${GROUND}:${tx},${tz}`;
    const ldraw = hand.ldraw;
    const x0 = tx * MAT_TILE - MAT_HALF + 1;
    const z0 = tz * MAT_TILE - MAT_HALF + 1;
    const tile: [V3, V3] = [
      [x0, -1, z0],
      [x0 + MAT_TILE - 2, 0, z0 + MAT_TILE - 2],
    ];
    return spotCache.get(
      cacheKey,
      () => askSpots({ model: fitModel(), ldraw, colour, around: tile, ground: tile }),
      refreshGhost,
    );
  }

  /** Where the part in hand can go near a part of the model (or anywhere on a small model), cached. */
  function spotsFor(near: string | undefined): readonly Spot[] | undefined {
    if (hand === undefined) return undefined;
    const parts = working();
    const small = parts.length < SMALL_MODEL;
    const cacheKey = `${version}|${moving?.id ?? ""}|${apart()?.[0] ?? ""}|${hand.ldraw}|${small ? "all" : near}`;
    const around = small || near === undefined ? undefined : parts.find((p) => p.id === near);
    if (!small && around === undefined) return undefined;
    const ldraw = hand.ldraw;
    return spotCache.get(
      cacheKey,
      () =>
        askSpots({
          model: fitModel(),
          ldraw,
          colour,
          ...(around === undefined ? {} : { around: fitter.bounds(fitPartOf(around)) }),
        }),
      refreshGhost,
    );
  }

  /**
   * Where the known build has the part in hand, best first, as places it can go: worked out off the main thread, and
   * kept until the model, the step, the part or its colour changes.
   */
  function hintSpots(): readonly Spot[] {
    const s = step();
    const g = apart();
    // Building a piece apart, the known build lines up with the piece (live hints are for the model only).
    const can = known !== undefined || (live?.state === "on" && g === undefined);
    if (hand === undefined || carrying !== undefined || !can || !hintsOn || s === undefined || working().length === 0) {
      // None now: the glows for what was in hand before go.
      hints = undefined;
      return [];
    }
    const k = `${version}|${hand.ldraw}|${colour}|${s.id}|${g?.[0] ?? ""}`;
    if (hints?.key === k) return hints.list === "pending" ? [] : hints.list.map(spotOf);
    hints = { key: k, list: "pending" };
    const ldraw = hand.ldraw;
    const took = (reply: SpotReply | HintReply | undefined): void => {
      if (hints?.key !== k) return;
      // Dropped before it answered: ask again when next wanted.
      if (reply === undefined) {
        hints = undefined;
        return;
      }
      const list = "hints" in reply ? reply.hints : [];
      hints = { key: k, list };
      // Not turned yet: it's held the way the best guess has it.
      const best = list[0];
      if (!touched && best !== undefined) held = { r: mul3(viewR(), best.pose.r) };
      drawLiveNote();
      refreshGhost();
    };
    if (known !== undefined) {
      const ids = g === undefined ? undefined : new Set(g.map((i) => booklet?.model.steps[i]?.id));
      void ask({
        kind: "hints",
        model: fitModel(),
        ldraw,
        colour,
        parts: ids === undefined ? known.parts : known.parts.filter((p) => ids.has(p.step)),
        order: known.order,
        step: s.id,
      }).then(took);
    } else if (live?.state === "on") {
      void askReader(live.steps, s.id, ldraw, colour, k).then(took);
    }
    drawLiveNote();
    return [];
  }
  /**
   * The booklet reader's ranked places for the part in hand (the question its own checker page asks: POST snaps and
   * hints alike), kept where they fit here, worked out on the hints worker. None if it can't say.
   */
  async function askReader(
    steps: readonly CheckerStep[],
    stepId: string,
    ldraw: string,
    colourCode: number,
    k: string,
  ): Promise<HintReply | undefined> {
    const all = booklet?.model.steps ?? [];
    const stepped: SteppedPart[] = model()
      .filter((p) => p.id !== moving?.id)
      .map((p) => ({ ...fitPartOf(p), step: all[putOn.get(p.id) ?? stepIndex]?.id ?? stepId }));
    const asked = readerRequest(steps, stepped, { ldraw, colour: colourCode }, stepId);
    if (asked === undefined) return { id: 0, hints: [] };
    const post = (path: string): Promise<unknown> =>
      fetch(`/local-api/reader/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(asked.request),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    const [snaps, ranked] = await Promise.all([post("snaps"), post("hints")]);
    if (hints?.key !== k) return { id: 0, hints: [] };
    const places = parseReaderPlaces(snaps);
    const ranks = parseReaderRanks(ranked);
    if (places === undefined || ranks === undefined) {
      if (snaps === null) live = { state: "down" };
      return { id: 0, hints: [] };
    }
    const reply = await ask({
      kind: "reader-hints",
      model: stepped.map(({ step: _, ...p }) => p),
      ldraw,
      colour: colourCode,
      step: stepId,
      frame: asked.frame,
      places,
      ranks: [...ranks],
    });
    return reply === undefined || "hints" in reply ? reply : undefined;
  }
  const spotOf = (h: Hint): Spot => {
    const [lo, hi] = fitter.bounds({ ldraw: hand?.ldraw ?? "", colour, pose: h.pose });
    const centre: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    return h.loose ? { pose: h.pose, centre, loose: true } : { pose: h.pose, centre };
  };
  /** The hints glowing on the model, redrawn only when they change. */
  let glowing = "";
  function showHints(): void {
    const list = hand !== undefined && hints !== undefined && hints.list !== "pending" ? hints.list : [];
    const k = list.length === 0 ? "" : `${hints?.key}|${list.length}`;
    if (k === glowing || view === undefined || hand === undefined) {
      if (hand === undefined && glowing !== "") {
        view?.showHints([]);
        glowing = "";
      }
      return;
    }
    glowing = k;
    const ldraw = hand.ldraw;
    view.showHints(
      list.map((h) => ({ mesh: meshFor({ ldraw, colour, transform: transformOfPose(h.pose) }), rank: h.rank })),
    );
  }

  /** What a part of the model is called, for "it bumps into the …". */
  const nameOf = (part: Pick<FitPart, "ldraw" | "colour">): string => {
    const bin = LOOSE_BIN.flatMap((g) => g.parts).find((p) => p.ldraw === part.ldraw)?.name;
    const shade = colours[String(part.colour)]?.name.toLowerCase() ?? "";
    return bin === undefined ? `${shade} piece`.trim() : `${shade} ${bin}`.trim();
  };

  /** A point on a stud of a part's top (its sides or its top): that's pointing at the top, under the stud. */
  const onStud = (id: string | undefined, point: V3): Aim | undefined => {
    const part = model().find((p) => p.id === id);
    if (part === undefined) return undefined;
    const [lo] = fitter.bounds(fitPartOf(part));
    return point[1] - lo[1] <= STUD_BAND
      ? { point: [point[0], lo[1] + STUD_BAND - 0.5, point[2]], normal: [0, -1, 0] }
      : undefined;
  };

  /** The part in hand as held: the way it's turned, and the point it's held by. */
  // The part in hand is held as it shows (R, T and F turn it as the person sees it); in the model's frame it's turned
  // back by however the model is turned in the hands.
  const heldNow = (): Held | undefined =>
    hand === undefined
      ? undefined
      : { ldraw: hand.ldraw, colour, r: mul3(transpose3(viewR()), held.r), ...(held.grab ? { grab: held.grab } : {}) };

  /** The ghost where the part in hand would go, from the pointer: held the way it's held, where it's pointed. */
  /** The model shown faded while a piece is built apart beside it (the model is out of play then). */
  let fadedKey = "";
  function fadeModel(): void {
    const g = carrying === undefined ? apart() : undefined;
    const ids =
      g === undefined
        ? []
        : model()
            .filter((p) => !g.includes(putOn.get(p.id) ?? Number.NaN))
            .map((p) => p.id);
    const k = `${version}|${ids.join(",")}`;
    if (k === fadedKey) return;
    fadedKey = k;
    view?.dim(ids);
  }

  function refreshGhost(): void {
    keys.hidden = hand === undefined;
    if (view === undefined) return;
    fadeModel();
    if (carrying !== undefined) {
      pieceGhost(carrying);
      return;
    }
    if (working().length > 0) hintSpots();
    showHints();
    const h = heldNow();
    if (hand === undefined || h === undefined || pointerNdc === undefined || meshes.get(hand.ldraw) === undefined) {
      view.showGhost(undefined);
      current = undefined;
      return;
    }
    const hit = view.pick(pointerNdc.x, pointerNdc.y);
    if (hit === undefined) {
      view.showGhost(undefined);
      current = undefined;
      return;
    }
    const aim = aimOf(hit);
    lastNormal = aim.normal;
    lastAim = { part: hit.part, ...aim };
    if (hit.part !== undefined && !working().some((p) => p.id === hit.part)) {
      // Building a piece apart, the model is out of play.
      view.showGhost(undefined);
      current = undefined;
      tell("That's the model: build this piece on the mat beside it. It goes on the model once it's built.");
      return;
    }
    if (hit.part === undefined && turnedBy !== undefined) {
      // Turned in the hands, the model is off the mat: nothing goes on the mat till it stands again.
      view.showGhost(undefined);
      current = undefined;
      tell(
        working().length === 0
          ? "The model is turned over: V stands it back up, then put the piece's first part on the mat beside it."
          : "The model is turned over, off the mat: parts go on it, not the mat. V stands it back up.",
      );
      return;
    }
    const out: V3 = [
      aim.point[0] + aim.normal[0] * 10,
      aim.point[1] + aim.normal[1] * 10,
      aim.point[2] + aim.normal[2] * 10,
    ];
    // Where it can go near the part pointed at and on the mat under the pointer (worked out off the main thread).
    const onPart = hit.part === undefined ? [] : spotsFor(hit.part);
    // Turned in the hands, the model is off the mat: nothing goes on the mat then.
    const onMat = turnedBy === undefined && out[1] > -MAT_TILE ? matSpotsFor(out) : [];
    // A glowing hint pointed at wins: it goes there, the way the hint has it (the arrow keys move it off). Of the glows
    // under the pointer, the one in front, as the person sees it. Once the person turns the part, only a glow held its way wins: R turns it there.
    const glows = hintSpots().filter((g) => !touched || fitter.sameWay(h.ldraw, g.pose.r, h.r));
    const ray = view.ray(pointerNdc.x, pointerNdc.y);
    const on = hintOnRay(
      glows.map((s) => fitter.bounds({ ldraw: h.ldraw, colour, pose: s.pose })),
      ray,
    );
    const hinted = on === undefined ? undefined : glows[on];
    if (hinted !== undefined) {
      current = { pose: hinted.pose, ok: true, hint: true, ...(hinted.loose ? { loose: true } : {}) };
      tell(helpText());
      nudged(h);
      showCurrent();
      return;
    }
    if (onPart === undefined || onMat === undefined) {
      tell("Looking for where it fits…");
      if (current === undefined) view.showGhost(undefined);
      return;
    }
    const found = [...onPart, ...onMat];
    const pose = placeHeld(
      fitter,
      h,
      found.map((s) => s.pose),
      aim,
    );
    if (pose !== undefined) {
      const key = fitter.poseKey([{ ldraw: h.ldraw, colour, pose }]);
      const lift = found.find(
        (s) => s.lift !== undefined && fitter.poseKey([{ ldraw: h.ldraw, colour, pose: s.pose }]) === key,
      )?.lift;
      current = { pose, ok: true, ...(lift === undefined ? {} : { lift }) };
      tell(
        lift === undefined || turnedBy !== undefined
          ? helpText()
          : `Your ${hand.name} goes underneath: the model lifts to stand on it.`,
      );
    } else {
      // It can't go here this way round: it shows red where it would be, and why.
      const there = heldAt(fitter, h, aim);
      const why = whyNotHeld(fitter, fitModel(), { ldraw: h.ldraw, colour, pose: there }, nameOf, found.length > 0);
      current = { pose: there, ok: false };
      tell(`Your ${hand.name} can't go there: ${why}.`);
    }
    nudged(h);
    showCurrent();
  }

  /** The place in hand moved on by the arrow keys, if they moved it from this place: green where it can go there. */
  function nudged(h: Held): void {
    const was = current;
    if (nudge === undefined || was === undefined || hand === undefined) return;
    if (nudge.base !== fitter.poseKey([{ ldraw: h.ldraw, colour, pose: was.pose }])) {
      nudge = undefined;
      return;
    }
    const by = nudge.by;
    const part = {
      ldraw: h.ldraw,
      colour,
      pose: { r: was.pose.r, t: [0, 1, 2].map((a) => (was.pose.t[a] ?? 0) + (by[a] ?? 0)) as unknown as V3 },
    };
    const key = fitter.poseKey([part]);
    const spots = spotCache.get(
      `${version}|${moving?.id ?? ""}|${apart()?.[0] ?? ""}|${h.ldraw}|${colour}|at:${key}`,
      () => askSpots({ model: fitModel(), ldraw: h.ldraw, colour, around: fitter.bounds(part) }),
      refreshGhost,
    );
    if (spots === undefined) {
      current = { pose: part.pose, ok: false };
      tell("Looking for where it fits…");
      return;
    }
    const spot = spots.find((s) => fitter.poseKey([{ ldraw: h.ldraw, colour, pose: s.pose }]) === key);
    current =
      spot === undefined
        ? { pose: part.pose, ok: false }
        : { pose: part.pose, ok: true, ...(spot.lift === undefined ? {} : { lift: spot.lift }) };
    tell(
      spot === undefined
        ? `Your ${hand.name} can't go there: ${whyNotHeld(fitter, fitModel(), part, nameOf, false)}. The arrow keys move it on.`
        : `Moved over: click to put it on there. The arrow keys move it on; pointing somewhere else lets it go.`,
    );
  }

  /**
   * Moves the part in hand a stud (arrow keys): left, right, away or near as the screen shows it, along whichever of the
   * model's sides is nearest that way.
   */
  function nudgeBy(key: string): void {
    const h = heldNow();
    if (view === undefined || h === undefined || current === undefined || carrying !== undefined) return;
    const flat = (v: readonly number[]): [number, number] => [v[0] ?? 0, v[2] ?? 0];
    const ahead = flat(view.ray(0, 0).dir);
    const side = flat(view.ray(0.2, 0).dir).map((v, i) => v - (ahead[i] ?? 0));
    const way =
      key === "ArrowUp"
        ? ahead
        : key === "ArrowDown"
          ? ahead.map((v) => -v)
          : key === "ArrowRight"
            ? side
            : side.map((v) => -v);
    // In the view's frame (LDraw), then into the model's, turned as it shows.
    const along: V3 =
      Math.abs(way[0] ?? 0) >= Math.abs(way[1] ?? 0)
        ? [Math.sign(way[0] ?? 0) * STUD, 0, 0]
        : [0, 0, Math.sign(way[1] ?? 0) * STUD];
    const r = transpose3(viewR());
    const inModel = [0, 1, 2].map(
      (i) => at3(r, i * 3) * along[0] + at3(r, i * 3 + 1) * along[1] + at3(r, i * 3 + 2) * along[2],
    );
    const base = nudge === undefined ? fitter.poseKey([{ ldraw: h.ldraw, colour, pose: current.pose }]) : nudge.base;
    const was = nudge?.by ?? [0, 0, 0];
    nudge = { base, by: [0, 1, 2].map((a) => (was[a] ?? 0) + (inModel[a] ?? 0)) as unknown as V3 };
    refreshGhost();
  }

  /** The face pointed at: a face of the model, or the mat's top (not a stud's side, nearer the camera). */
  const aimOf = (hit: NonNullable<ReturnType<BuildView["pick"]>>): Aim =>
    hit.part === undefined && hit.onMat !== undefined
      ? { point: hit.onMat, normal: [0, -1, 0] }
      : (onStud(hit.part, hit.point) ?? { point: hit.point, normal: hit.normal });

  /** The piece in hand as held: its parts in its own frame, turned the way it's held (in the model's frame). */
  const pieceHeld = (piece: NonNullable<typeof carrying>) => ({
    parts: piece.local,
    r: mul3(transpose3(viewR()), held.r),
  });

  /** Where the piece in hand can go near a part of the model (or anywhere on a small one), or on the mat's tile. */
  function pieceSpotsFor(piece: NonNullable<typeof carrying>, near: string | undefined, onMat: V3 | undefined) {
    const parts = working();
    const small = parts.length < SMALL_MODEL;
    let around: [V3, V3] | undefined;
    let ground: [V3, V3] | undefined;
    let where = "all";
    if (onMat !== undefined) {
      if (Math.abs(onMat[0]) >= MAT_HALF || Math.abs(onMat[2]) >= MAT_HALF) return [];
      const tx = Math.floor((onMat[0] + MAT_HALF) / MAT_TILE);
      const tz = Math.floor((onMat[2] + MAT_HALF) / MAT_TILE);
      const x0 = tx * MAT_TILE - MAT_HALF + 1;
      const z0 = tz * MAT_TILE - MAT_HALF + 1;
      ground = [
        [x0, -1, z0],
        [x0 + MAT_TILE - 2, 0, z0 + MAT_TILE - 2],
      ];
      around = ground;
      where = `${GROUND}:${tx},${tz}`;
    } else if (!small) {
      const part = parts.find((p) => p.id === near);
      if (part === undefined) return undefined;
      around = fitter.bounds(fitPartOf(part));
      where = part.id;
    }
    const unit = piece.local;
    return spotCache.get(
      `${version}|piece:${piece.ids.join(",")}|${where}`,
      () =>
        askSpots({
          model: fitModel(),
          ldraw: PIECE,
          colour,
          unit,
          ...(around === undefined ? {} : { around }),
          ...(ground === undefined ? {} : { ground }),
        }),
      refreshGhost,
    );
  }

  /** The ghost of the piece in hand, from the pointer: as a part's, the piece held the way it's held. */
  function pieceGhost(piece: NonNullable<typeof carrying>): void {
    if (view === undefined) return;
    showPieceHints(piece);
    const hit = pointerNdc === undefined ? undefined : view.pick(pointerNdc.x, pointerNdc.y);
    if (hit === undefined || pointerNdc === undefined) {
      view.showGhost(undefined);
      current = undefined;
      return;
    }
    const aim = aimOf(hit);
    lastAim = { part: hit.part, ...aim };
    const h = pieceHeld(piece);
    // A glow pointed at wins: the piece goes there, and is held that way from then on.
    const ray = view.ray(pointerNdc.x, pointerNdc.y);
    const glows = hintsOn ? piece.hints : [];
    const on = hintOnRay(
      glows.map((pose) => boxOf(fitter, groupAt(piece.local, pose))),
      ray,
    );
    const hinted = on === undefined ? undefined : glows[on];
    if (hinted !== undefined) {
      current = { pose: hinted, ok: true, hint: true };
      held = { r: mul3(viewR(), hinted.r) };
      tell(helpText());
      showCurrent();
      return;
    }
    const onMat = hit.part === undefined && turnedBy === undefined ? aim.point : undefined;
    const found = pieceSpotsFor(piece, hit.part, onMat);
    lastPlaces = found ?? [];
    if (found === undefined) {
      tell("Looking for where it fits…");
      if (current === undefined) view.showGhost(undefined);
      return;
    }
    const pose = placeGroup(
      fitter,
      h,
      found.map((sp) => sp.pose),
      aim,
      ray,
    );
    if (pose !== undefined) {
      const key = fitter.poseKey(groupAt(piece.local, pose));
      const lift = found.find(
        (sp) => sp.lift !== undefined && fitter.poseKey(groupAt(piece.local, sp.pose)) === key,
      )?.lift;
      current = { pose, ok: true, ...(lift === undefined ? {} : { lift }) };
      tell(lift === undefined ? helpText() : "Your piece goes underneath: the model lifts to stand on it.");
    } else {
      current = { pose: groupHeldAt(fitter, h, aim), ok: false };
      tell(
        found.length > 0
          ? "Your piece doesn't fit there this way round: R turns it, T tilts it, F turns it over."
          : "Your piece can't go there: there's nothing for it to join.",
      );
    }
    showCurrent();
  }

  /** Why the piece in hand has no glow, for the harness. */
  let hintWhy = "";
  /** The places the piece in hand could go found at the pointer last, for the harness. */
  let lastPlaces: readonly Spot[] = [];
  /** Where a known build has the piece in hand go, glowing on the model. */
  let pieceGlow = "";
  function showPieceHints(piece: NonNullable<typeof carrying>): void {
    const k = hintsOn ? `${version}|${piece.ids.join(",")}|${piece.hints.length}` : "";
    if (k === pieceGlow || view === undefined) return;
    pieceGlow = k;
    view.showHints(
      hintsOn ? piece.hints.map((pose, i) => ({ mesh: meshOfParts(groupAt(piece.local, pose)), rank: i + 1 })) : [],
    );
  }

  /** Several parts' meshes as one, in the bake's form. */
  const meshOfParts = (parts: readonly FitPart[]): BakedMeshData =>
    packParts(
      parts.map((p, i) => ({ id: `p${i}`, ldraw: p.ldraw, colour: p.colour, transform: transformOfPose(p.pose) })),
      (id) => meshes.get(id)?.lods[0],
      table,
    ).mesh;

  /** Picks up the next of a booklet piece's pieces still beside the model (one, or each of a "2x" piece's in turn). */
  function pickUpNext(steps: readonly number[]): void {
    const next = stillApart(steps)[0];
    if (next !== undefined) pickUp(next.map((p) => p.id));
  }

  /** The piece a part is in: the parts touching it, and those touching them. */
  const pieceAround = (id: PartId): PartId[] =>
    clustersOf(fitter, model())
      .find((c) => c.some((p) => p.id === id))
      ?.map((p) => p.id) ?? [id];

  /**
   * Picks a piece up whole (Shift+M, or a piece built apart once it's built): its parts come off the mat into the
   * hand, the way they lie, until put down. Where a known build has it go, it's held that way.
   */
  function pickUp(ids: readonly PartId[]): void {
    if (view === undefined || store === undefined || ids.length === 0) return;
    const was = model().filter((p) => ids.includes(p.id));
    const { parts, connections } = store.state.assembly;
    const standing = supported(fitter, parts, connections);
    const left = supported(
      fitter,
      parts.filter((p) => !ids.includes(p.id)),
      connections.filter((c) => !ids.includes(c.a) && !ids.includes(c.b)),
    );
    if (parts.some((p) => !ids.includes(p.id) && standing.has(p.id) && !left.has(p.id))) {
      tell("Something stands on that piece: move what's on top first.");
      return;
    }
    putBack();
    if (hand !== undefined) pick(hand.ldraw, hand.name);
    setChosen(undefined);
    const [lo, hi] = boxOf(fitter, was.map(fitPartOf));
    const origin: V3 = [
      Math.round((lo[0] + hi[0]) / 40) * 20,
      Math.round(hi[1]),
      Math.round((lo[2] + hi[2]) / 40) * 20,
    ];
    const local = was.map((p): FitPart => {
      const f = fitPartOf(p);
      return {
        ...f,
        pose: { r: f.pose.r, t: [f.pose.t[0] - origin[0], f.pose.t[1] - origin[1], f.pose.t[2] - origin[2]] },
      };
    });
    for (const p of was) view.removePart(p.id);
    carrying = { ids: [...ids], was, local, origin, hints: [] };
    carrying.hints = pieceHints(carrying);
    hand = { ldraw: PIECE, name: "piece" };
    // Held the way the glow has it (hints off, the way it lay: nothing gives the answer away).
    const best = hintsOn ? carrying.hints[0] : undefined;
    held = { r: best === undefined ? viewR() : mul3(viewR(), best.r) };
    touched = false;
    current = undefined;
    drawBin();
    // The camera to the model, and to where the piece glows if it does, so its place is in sight.
    const rest = working().map(fitPartOf);
    const glow = hintsOn && best !== undefined ? groupAt(local, best) : [];
    if (rest.length + glow.length > 0) view.frame(...boxOf(fitter, [...rest, ...glow]));
    tell(helpText());
    refreshGhost();
  }

  /**
   * Where a known build of the model has the piece in hand: its parts lined up with the known build where they lie
   * (as built apart), then put where the known build has them on the model. Only where it fits there now.
   */
  function pieceHints(piece: NonNullable<typeof carrying>): Pose[] {
    hintWhy = "no known build";
    if (known === undefined || booklet === undefined) return [];
    const steps = pieceSteps(putOn.get(piece.ids[0] ?? "") ?? -1);
    hintWhy = "not a booklet piece";
    if (steps === undefined) return [];
    const ids = new Set(steps.map((i) => booklet?.model.steps[i]?.id));
    const rest = working();
    const onModelAt = anchorOf(known.parts, rest.map(fitPartOf));
    hintWhy = "the model doesn't line up with the known build";
    if (onModelAt === undefined) return [];
    hintWhy = "the piece doesn't line up with the known build";
    const near = (v: number): number => (Math.abs(v - Math.round(v)) < 1e-3 ? Math.round(v) + 0 : v);
    const out: Pose[] = [];
    // Each way the piece lines up with the known build: a piece built twice lines up with both copies, and the one
    // already on the model is taken.
    for (const builtAt of anchorsOf(
      known.parts.filter((p) => ids.has(p.step)),
      piece.was.map(fitPartOf),
    )) {
      if (out.length >= 3) break;
      const raw = composePose(onModelAt, inversePose(builtAt));
      const by: Pose = {
        r: raw.r.map(near) as unknown as M3,
        t: raw.t.map((v) => Math.round(v * 1000) / 1000 + 0) as unknown as V3,
      };
      // In the piece's own frame: its parts are at `origin` less.
      const pose = composePose(by, { r: UPRIGHT, t: piece.origin });
      const key = fitter.poseKey(groupAt(piece.local, pose));
      if (out.some((o) => fitter.poseKey(groupAt(piece.local, o)) === key)) continue;
      const moved = piece.was.map((p) => ({ ...p, transform: movedBy(transformOfPose(by), p.transform) }));
      const put = placePiece(fitter, rest, moved);
      if (typeof put === "string") {
        hintWhy = `where the known build has it: ${put}`;
        continue;
      }
      out.push(pose);
    }
    return out;
  }

  function showCurrent(): void {
    if (view === undefined || hand === undefined || current === undefined) return;
    if (carrying !== undefined) {
      view.showGhost(meshOfParts(groupAt(carrying.local, current.pose)), current.ok);
      return;
    }
    view.showGhost(meshFor({ ldraw: hand.ldraw, colour, transform: transformOfPose(current.pose) }), current.ok);
  }

  /** Turns the part in hand a quarter about the vertical (R; Shift+R back). */
  function turn(back = false): void {
    if (hand === undefined) return;
    held = { r: turned(held.r, back) };
    touched = true;
    refreshGhost();
  }

  /** Tips the part in hand a quarter over (T; Shift+T back). */
  function tilt(back = false): void {
    if (hand === undefined) return;
    held = { r: tilted(held.r, back) };
    touched = true;
    refreshGhost();
  }

  /**
   * Turns the model in the hands, as a person turns a model over to build on its underside: over (V) or onto its side
   * (Shift+V), lifted off the mat; the same again stands it back. Only how it shows: its parts don't move.
   */
  function turnOver(way: "over" | "side"): void {
    if (view === undefined) return;
    // The part in hand turns with the model, so it still goes on the way it would have (a wheel holder's studs into the
    // underside); F turns it over on its own.
    const inModel = mul3(transpose3(viewR()), held.r);
    if (turnedBy?.way === way) turnedBy = undefined;
    else {
      const boxes = model()
        .filter((p) => p.id !== moving?.id)
        .map((p) => fitter.bounds(fitPartOf(p)));
      if (boxes.length === 0) {
        tell("Put a part on first: then V turns the model over to build on its underside.");
        return;
      }
      const lo = [0, 1, 2].map((a) => Math.min(...boxes.map((b) => b[0][a] ?? 0)));
      const hi = [0, 1, 2].map((a) => Math.max(...boxes.map((b) => b[1][a] ?? 0)));
      const c = [0, 1, 2].map((a) => ((lo[a] ?? 0) + (hi[a] ?? 0)) / 2);
      const r = way === "over" ? TURNED_OVER : ON_ITS_SIDE;
      const turn = (v: readonly number[]): number[] =>
        [0, 1, 2].map(
          (i) => at3(r, i * 3) * (v[0] ?? 0) + at3(r, i * 3 + 1) * (v[1] ?? 0) + at3(r, i * 3 + 2) * (v[2] ?? 0),
        );
      // Turned about its middle, then up off the mat so its lowest point (largest y) is LIFTED above it.
      let lowest = Number.NEGATIVE_INFINITY;
      for (let k = 0; k < 8; k++) {
        const corner = [k & 1 ? hi[0] : lo[0], k & 2 ? hi[1] : lo[1], k & 4 ? hi[2] : lo[2]].map(
          (v, a) => (v ?? 0) - (c[a] ?? 0),
        );
        lowest = Math.max(lowest, (turn(corner)[1] ?? 0) + (c[1] ?? 0));
      }
      const rc = turn(c);
      const t: V3 = [
        (c[0] ?? 0) - (rc[0] ?? 0),
        (c[1] ?? 0) - (rc[1] ?? 0) - LIFTED - lowest,
        (c[2] ?? 0) - (rc[2] ?? 0),
      ];
      turnedBy = { way, r, t };
    }
    held = { ...held, r: mul3(viewR(), inModel) };
    view.turnModel(turnedBy === undefined ? undefined : { r: turnedBy.r, t: turnedBy.t });
    turnButton.textContent = turnedBy === undefined ? "Turn over" : "Stand it up";
    turnButton.setAttribute("aria-pressed", String(turnedBy !== undefined));
    api.frameAll();
    current = undefined;
    refreshGhost();
    tell(
      turnedBy === undefined
        ? helpText()
        : `The model is turned ${turnedBy.way === "over" ? "over" : "on its side"}: put parts on what faces you. V stands it back up.`,
    );
  }

  /** Turns the part in hand over (F). */
  function flip(): void {
    if (hand === undefined) return;
    held = { r: flipped(held.r) };
    touched = true;
    refreshGhost();
  }

  /** Holds the part in hand by the next (E) or the previous (Q) of its connections, across the face pointed at. */
  function regrip(back: boolean): void {
    if (carrying !== undefined) return;
    const h = heldNow();
    if (h === undefined) return;
    const grab = nextGrab(fitter, h, lastNormal, back);
    held = grab === "middle" ? { r: held.r } : { r: held.r, grab };
    refreshGhost();
  }

  /** Picks a placed part up: it goes into the hand, turned and flipped as it was, until it is put down. */
  function lift(id: string): void {
    const part = model().find((p) => p.id === id);
    if (part === undefined || view === undefined || store === undefined) return;
    // As the build would judge the move: a part standing on it would be left in the air.
    const { parts, connections } = store.state.assembly;
    const standing = supported(fitter, parts, connections);
    const left = supported(
      fitter,
      parts.filter((p) => p.id !== id),
      connections.filter((c) => c.a !== id && c.b !== id),
    );
    if (parts.some((p) => p.id !== id && standing.has(p.id) && !left.has(p.id))) {
      tell("Something stands on that part: move what's on top first.");
      return;
    }
    putBack();
    setChosen(undefined);
    view.removePart(part.id);
    moving = part;
    colour = part.colour;
    drawPalette();
    const label =
      LOOSE_BIN.flatMap((g) => g.parts).find((p) => p.ldraw === part.ldraw)?.name ??
      `${colours[String(part.colour)]?.name ?? part.ldraw} piece`;
    hand = { ldraw: part.ldraw, name: label };
    const r = poseOfTransform(part.transform).r;
    held = { r: mul3(viewR(), r) };
    touched = true;
    current = undefined;
    drawBin();
    tell(helpText());
    void loadPart(part.ldraw).then(() => refreshGhost());
  }

  /** Puts a picked-up part back where it was, if one is in hand. */
  function putBack(): void {
    const piece = carrying;
    if (piece !== undefined) {
      carrying = undefined;
      hand = undefined;
      current = undefined;
      for (const p of model().filter((m) => piece.ids.includes(m.id))) view?.addPart(p.id, meshFor(p));
      view?.showGhost(undefined);
      view?.showHints([]);
      pieceGlow = "";
      return;
    }
    const part = moving;
    if (part === undefined) return;
    moving = undefined;
    hand = undefined;
    current = undefined;
    view?.addPart(part.id, meshFor(part));
    view?.showGhost(undefined);
  }

  function place(): void {
    const spot = current;
    if (hand === undefined || spot === undefined || store === undefined) return;
    if (!spot.ok) {
      tell(`Your ${hand.name} can't go there. ${keysHelp}`);
      return;
    }
    nudge = undefined;
    const piece = carrying;
    if (piece !== undefined) {
      // The piece's parts go where they are in the ghost: moved by the ghost's pose after their own frame's.
      const by = transformOfPose(
        composePose(spot.pose, { r: UPRIGHT, t: [-piece.origin[0], -piece.origin[1], -piece.origin[2]] }),
      );
      const back = transformOfPose(inversePose(poseOfTransform(by)));
      // Out of the hand first: the model's change redraws the screen as it is after.
      carrying = undefined;
      hand = undefined;
      current = undefined;
      view?.showGhost(undefined);
      view?.showHints([]);
      pieceGlow = "";
      if (propose([{ kind: "move-group", parts: piece.ids, by }])) {
        undo.push([{ kind: "move-group", parts: piece.ids, by: back }]);
        api.frameAll();
        drawBin();
        tell(helpText());
        // A booklet piece built more than once ("2x"): the next one comes to hand.
        const g = pieceSteps(putOn.get(piece.ids[0] ?? "") ?? -1);
        if (g !== undefined && !onModel.has(g[0] ?? -1) && stillApart(g).length > 0) {
          pickUpNext(g);
          tell("That one's on. Here's the next: put it on the same way.");
        }
      } else {
        // Refused: still in hand (its parts are off the mat while it is).
        const why = say.textContent ?? "";
        carrying = piece;
        hand = { ldraw: PIECE, name: "piece" };
        for (const id of piece.ids) view?.removePart(id);
        refreshGhost();
        tell(why);
      }
      return;
    }
    const before = store.state.assembly.nextPartId;
    const transform = transformOfPose(spot.pose) as Transform;
    const was = moving;
    if (was !== undefined) {
      moving = undefined;
      if (propose([{ kind: "move-part", part: was.id, transform }])) {
        undo.push([{ kind: "move-part", part: was.id, transform: was.transform }]);
        hand = undefined;
        view?.showGhost(undefined);
        tell(helpText());
      } else moving = was;
      return;
    }
    // On a piece built apart, only the piece goes up to stand on a part put under it.
    const g = apart();
    const onPiece = g === undefined ? [] : partsOf(g).map((p) => p.id);
    if (
      propose([
        {
          kind: "add-part",
          ldraw: hand.ldraw,
          colour,
          transform,
          ...(spot.loose ? { loose: true } : {}),
          ...(onPiece.length > 0 ? { piece: onPiece } : {}),
        },
      ])
    ) {
      undo.push([{ kind: "remove-part", part: `p${before.toString(36)}` }]);
      tell(helpText());
    }
  }

  // ---- input ------------------------------------------------------------------------------------------------------
  const ndc = (event: PointerEvent): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * 2 - 1,
      y: -((event.clientY - rect.top) / rect.height) * 2 + 1,
    };
  };
  let down: { x: number; y: number; button: number } | undefined;
  let dropped = false;
  const overCanvas = (event: PointerEvent): boolean =>
    document.elementFromPoint(event.clientX, event.clientY) === canvas;
  window.addEventListener("pointermove", (event) => {
    const d = dragging;
    if (d === undefined || root.hidden) return;
    if (!d.moved && Math.hypot(event.clientX - d.x, event.clientY - d.y) > DRAG) {
      d.moved = true;
      d.take();
    }
    if (d.moved && event.target !== canvas) {
      pointerNdc = overCanvas(event) ? ndc(event) : undefined;
      refreshGhost();
    }
  });
  window.addEventListener("pointerup", (event) => {
    const d = dragging;
    dragging = undefined;
    view?.holdCamera(false);
    if (d === undefined || !d.moved || root.hidden) return;
    dropped = true;
    if (!overCanvas(event)) {
      putBack();
      tell(helpText());
      return;
    }
    pointerNdc = ndc(event);
    void settle().then(() => {
      refreshGhost();
      place();
      // Let go where it can't go: a part picked up from the model goes back where it was.
      if (moving !== undefined || carrying !== undefined) {
        putBack();
        tell(`It can't go there, so it went back.`);
      }
    });
  });
  canvas.addEventListener("pointermove", (event) => {
    pointerNdc = ndc(event);
    if (down === undefined || dragging?.moved === true) refreshGhost();
  });
  canvas.addEventListener("pointerleave", () => {
    pointerNdc = undefined;
    refreshGhost();
  });
  canvas.addEventListener("pointerdown", (event) => {
    down = { x: event.clientX, y: event.clientY, button: event.button };
    // Pressed on a part of the model with nothing in hand: dragging it picks it up (the camera stays put).
    if (event.button !== 0 || hand !== undefined || view === undefined) return;
    const hit = view.pick(ndc(event).x, ndc(event).y);
    const id = hit?.part;
    if (id === undefined) return;
    view.holdCamera(true);
    dropped = false;
    // With Shift, the whole piece the part is in.
    const take = event.shiftKey ? () => pickUp(pieceAround(id)) : () => lift(id);
    dragging = { x: event.clientX, y: event.clientY, moved: false, take };
  });
  canvas.addEventListener("pointerup", (event) => {
    const was = down;
    down = undefined;
    if (dragging?.moved === true) return; // a drop from the tray: the window's pointerup puts it on
    if (was === undefined || Math.hypot(event.clientX - was.x, event.clientY - was.y) > 5) return;
    pointerNdc = ndc(event);
    if (was.button === 2) {
      turn();
      return;
    }
    if (was.button !== 0) return;
    if (hand !== undefined) {
      refreshGhost();
      place();
      return;
    }
    const hit = view?.pick(pointerNdc.x, pointerNdc.y);
    setChosen(hit?.part === chosen ? undefined : hit?.part);
  });
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  const onKey = (event: KeyboardEvent): void => {
    if (root.hidden || event.target === nameInput) return;
    const k = event.key.toLowerCase();
    if (event.metaKey || event.ctrlKey ? false : k === "r") turn(event.shiftKey);
    else if (k === "t" && !event.metaKey && !event.ctrlKey) tilt(event.shiftKey);
    else if (k === "f" && !event.metaKey && !event.ctrlKey) flip();
    else if (k === "v" && !event.metaKey && !event.ctrlKey) turnOver(event.shiftKey ? "side" : "over");
    else if ((k === "q" || k === "e") && hand !== undefined && !event.metaKey && !event.ctrlKey) regrip(k === "q");
    else if (event.key.startsWith("Arrow") && hand !== undefined && carrying === undefined) {
      event.preventDefault();
      nudgeBy(event.key);
    } else if (event.key === "M" && chosen !== undefined && hand === undefined) {
      const was = chosen;
      pickUp(pieceAround(was));
    } else if (event.key === "m" && chosen !== undefined && hand === undefined) lift(chosen);
    else if (event.key === "Escape") {
      if (moving !== undefined || carrying !== undefined) {
        putBack();
        tell(helpText());
      } else if (hand !== undefined) pick(hand.ldraw, hand.name);
      else setChosen(undefined);
    } else if ((event.key === "Delete" || event.key === "Backspace") && chosen !== undefined) removeButton.click();
    else if (event.key === "z" && (event.metaKey || event.ctrlKey)) undoButton.click();
    else return;
    event.preventDefault();
  };
  window.addEventListener("keydown", onKey);

  // ---- open, finish, close ----------------------------------------------------------------------------------------
  /** Done was pressed once with a piece still beside the model: pressed again, it saves as it is. */
  let doneAnyway = false;
  async function finish(): Promise<void> {
    if (store === undefined || model().length === 0) return;
    const left =
      booklet === undefined
        ? undefined
        : pieces.find((g) => partsOf(g).length > 0 && !onModel.has(g[0] ?? -1) && !isOn(g));
    if (left !== undefined && booklet !== undefined && !doneAnyway) {
      doneAnyway = true;
      tell(
        `Your piece from step ${booklet.model.steps[left[0] ?? 0]?.number ?? ""} is still beside the model: put it on, or press Done again to save it as it is.`,
      );
      return;
    }
    const name = nameInput.value.trim() || "My build";
    if (name !== store.state.assembly.name && !propose([{ kind: "rename", name }])) return;
    doneButton.disabled = true;
    tell("Saving and baking your build…");
    const response = await fetch("/local-api/free-build", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Built from a booklet: it says which, so it can be told apart from a free build later.
      body: JSON.stringify(
        booklet === undefined
          ? store.state.assembly
          : {
              ...store.state.assembly,
              tags: [...store.state.assembly.tags, `booklet:${booklet.set}/${booklet.model.key}`],
            },
      ),
    })
      .then((r) => r.json() as Promise<{ ok?: boolean; key?: string; error?: string }>)
      .catch((error: unknown): { ok?: boolean; key?: string; error?: string } => ({ ok: false, error: String(error) }));
    if (response.ok !== true || response.key === undefined) {
      tell(`It couldn't be saved: ${response.error ?? "no answer"}`);
      drawButtons();
      return;
    }
    hooks.built(response.key);
  }

  const settle = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 50)); // the part's mesh, then the asking
    for (let i = 0; i < 200 && (spotCache.pending() || hints?.list === "pending"); i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  };
  const api: BuilderApi = {
    async hold(ldraw, code) {
      await loadPart(ldraw);
      colour = code;
      drawPalette();
      const name =
        LOOSE_BIN.flatMap((g) => g.parts).find((p) => p.ldraw === ldraw)?.name ?? colours[String(code)]?.name ?? ldraw;
      if (hand?.ldraw !== ldraw) pick(ldraw, name);
      await settle();
    },
    async add(ldraw, code, transform) {
      await loadPart(ldraw);
      const result = store?.propose({ kind: "add-part", ldraw, colour: code, transform }, new Date().toISOString());
      return result === undefined ? { ok: false, reason: "not open" } : result.ok ? { ok: true } : result;
    },
    async aim(x, y) {
      const rect = canvas.getBoundingClientRect();
      pointerNdc = { x: ((x - rect.left) / rect.width) * 2 - 1, y: -((y - rect.top) / rect.height) * 2 + 1 };
      refreshGhost();
      await settle();
      refreshGhost();
      return current?.ok === true;
    },
    click() {
      if (hand !== undefined) place();
      else if (pointerNdc !== undefined) {
        const hit = view?.pick(pointerNdc.x, pointerNdc.y);
        setChosen(hit?.part);
      }
    },
    turn,
    screenOf(point) {
      const w = view?.shown(point) ?? point;
      const p = view?.viewport.project(w[0] / 20, -w[1] / 20, -w[2] / 20) ?? { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
    },
    frameAll() {
      const boxes = model().map((p) => fitter.bounds(fitPartOf(p)));
      if (boxes.length === 0) return;
      const lo = [0, 1, 2].map((a) => Math.min(...boxes.map((b) => b[0][a] ?? 0)));
      const hi = [0, 1, 2].map((a) => Math.max(...boxes.map((b) => b[1][a] ?? 0)));
      view?.frame([lo[0] ?? 0, lo[1] ?? 0, lo[2] ?? 0], [hi[0] ?? 0, hi[1] ?? 0, hi[2] ?? 0]);
    },
    parts: () => model().length,
    booklet: (set, key, options) => chooseBooklet(set, key, options),
    step: (index) => goToStep(index),
    hints: () => (hints === undefined || hints.list === "pending" ? 0 : hints.list.length),
    reader: () => live?.state,
    lift: () => liftedBy,
    placed: () => model().map((p) => ({ ldraw: p.ldraw, transform: [...p.transform] })),
    ghost: () => {
      return current?.ok === true ? transformOfPose(current.pose) : undefined;
    },
    aimed: () => lastAim,
    heldTurn: () => (hand === undefined ? undefined : [...mul3(transpose3(viewR()), held.r)]),
    modelTurn: () => [...viewR()],
    bestHint: () => {
      const best = hints?.list === "pending" ? undefined : hints?.list[0];
      if (best === undefined || hand === undefined) return undefined;
      const [lo, hi] = fitter.bounds({ ldraw: hand.ldraw, colour, pose: best.pose });
      return { top: [(lo[0] + hi[0]) / 2, lo[1] + 4, (lo[2] + hi[2]) / 2], transform: [...transformOfPose(best.pose)] };
    },
    async matOffset(ldraw, transform) {
      await loadPart(ldraw);
      const part = fitPartOf({ ldraw, colour, transform });
      const dy = -fitter.lowest(part);
      for (const dx of [0, 10, -10]) {
        for (const dz of [0, 10, -10]) {
          const { r, t } = part.pose;
          const moved = { ...part, pose: { r, t: [t[0] + dx, t[1] + dy, t[2] + dz] as const } };
          const [lo, hi] = fitter.bounds(moved);
          if (onTheMat(fitter, moved, false) === 0 && fitter.fits(groundNear(lo, hi, 4), moved)) return [dx, dy, dz];
        }
      }
      // No way onto the studs: it rests on top of them where it is.
      return joinsMat(fitter, ldraw) ? undefined : [0, STUD_TOPS - fitter.lowest(part), 0];
    },
    setHints,
    async boxOf(ldraw, transform) {
      if ((await loadPart(ldraw)) === undefined) return undefined;
      return fitter.bounds(fitPartOf({ ldraw, colour, transform: transform as unknown as Transform }));
    },
    hintList: () =>
      hints === undefined || hints.list === "pending" ? [] : hints.list.map((h) => [...transformOfPose(h.pose)]),
    pieces: () => ({ all: pieces.map((g) => [...g]), apart: apart() }),
    apartRoom: () => roomNow(),
    pickUpPiece: (part) => pickUp(pieceAround(part)),
    carried: () => {
      const piece = carrying;
      if (piece === undefined) return undefined;
      const best = piece.hints[0];
      const top = (pose: Pose): number[] => {
        const [lo, hi] = boxOf(fitter, groupAt(piece.local, pose));
        return [(lo[0] + hi[0]) / 2, lo[1] + 2, (lo[2] + hi[2]) / 2];
      };
      return {
        ids: [...piece.ids],
        hints: piece.hints.length,
        ghost:
          current?.ok === true
            ? groupAt(piece.local, current.pose).map((p) => [...transformOfPose(p.pose)])
            : undefined,
        glowTop: best === undefined || !hintsOn ? undefined : top(best),
        hintWhy: piece.hints.length > 0 ? "" : hintWhy,
        places: lastPlaces.map((sp) => [...transformOfPose(groupAt(piece.local, sp.pose)[0]?.pose ?? sp.pose)]),
      };
    },
    setApart: (isApart) => {
      const first = pieceSteps()?.[0];
      if (first !== undefined) setApart(first, isApart);
    },
    stepInfo: () =>
      booklet === undefined ? undefined : { index: stepIndex, of: booklet.model.steps.length, left: leftOnStep() },
    setTray() {
      const set = boxSet();
      const got = set === undefined || box?.set !== set ? undefined : box.parts;
      if (got === undefined || typeof got !== "object") return undefined;
      return {
        source: traySource(),
        groups: setPartsLeft(got, model()).map((g) => ({
          group: g.group,
          parts: g.parts.map((p) => ({ ldraw: p.ldraw, colour: p.colour, qty: p.qty, left: p.left })),
        })),
      };
    },
  };

  const screen: BuilderScreen = {
    api,
    open(forSet) {
      if (!root.hidden) return;
      root.hidden = false;
      hooks.toggled(true);
      if (view === undefined) view = createBuildView(canvas);
      fadedKey = "";
      key = freeKey(new Date());
      store = new Store(buildModel(fitter, emptyAssembly(key, nameInput.value.trim() || "My build")));
      liftedBy = 0;
      store.subscribe((events) => {
        for (const event of events) {
          // Which step each part went on, so the tray knows what the step still wants.
          if (event.type === "build.part-added") putOn.set(event.part.id, stepIndex);
          else if (event.type === "build.part-removed") putOn.delete(event.part);
          apply(event);
        }
        version++;
        doneAnyway = false;
        spotCache.clear();
        dropStale();
        current = undefined;
        drawCount();
        drawButtons();
        if (booklet !== undefined) {
          drawStep();
          if (group === THIS_STEP) drawBin();
          // The step's last of the part in hand (a piece's tray holds others besides): it goes back, so the next click
          // doesn't add one too many.
          const inHand = hand;
          const same = (p: StepPart): boolean => p.ldraw === inHand?.ldraw && p.colour === colour;
          const wanted = (asOneStep(booklet.model, stepsNow()) ?? step())?.parts.some(same) ?? false;
          const usedUp = leftOnStep().length === 0 || (wanted && !leftOnStep().some(same));
          if (usedUp && inHand !== undefined && carrying === undefined && group === THIS_STEP)
            pick(inHand.ldraw, inHand.name);
          // A piece built apart, all in: it's picked up to go on the model.
          const g = apart();
          const needs = needsOnStep();
          if (
            g !== undefined &&
            carrying === undefined &&
            events.some((e) => e.type === "build.part-added") &&
            needs.left.length === 0 &&
            needs.unknown === 0
          ) {
            queueMicrotask(() => pickUpNext(g));
          }
        }
        if (group !== THIS_STEP && traySource() === "set") {
          // The box's last of the part in hand: it goes back, as a step's does.
          const b = box?.parts;
          const inHand = hand;
          const last =
            inHand !== undefined &&
            typeof b === "object" &&
            setPartsLeft(b, model())
              .flatMap((g) => g.parts)
              .some((p) => p.ldraw === inHand.ldraw && p.colour === colour && p.left === 0);
          if (last && inHand !== undefined) pick(inHand.ldraw, inHand.name);
          else drawBin();
        }
        drawBooks();
        refreshGhost();
        // The first part: the camera turns to it.
        const [first, ...rest] = model();
        if (first !== undefined && rest.length === 0) view?.frame(...fitter.bounds(fitPartOf(first)));
      });
      undo.length = 0;
      turnedBy = undefined;
      turnButton.textContent = "Turn over";
      hand = undefined;
      chosen = undefined;
      booklet = undefined;
      stepIndex = 0;
      putOn.clear();
      forSetNo = forSet === undefined ? undefined : /-\d+$/.test(forSet.set) ? forSet.set : `${forSet.set}-1`;
      source = "set";
      group = "";
      drawStep();
      if (forSet !== undefined) nameInput.value = forSet.name;
      void Promise.all([tableLoaded, loadBooks()]).then(async () => {
        if (forSet !== undefined) {
          // Its booklet's folder is the set number, with or without its "-1".
          const folder = [forSet.set, forSet.set.replace(/-1$/, "")].find((f) => books?.has(f));
          const first = folder === undefined ? undefined : books?.get(folder)?.[0];
          if (folder !== undefined && first !== undefined) await chooseBooklet(folder, first.key);
          nameInput.value = forSet.name;
        }
        drawBooks();
        drawBin();
        drawPalette();
        drawCount();
        drawButtons();
        tell(helpText());
      });
    },
    close() {
      if (root.hidden) return;
      root.hidden = true;
      view?.dispose();
      view = undefined;
      store = undefined;
      hand = undefined;
      forSetNo = undefined;
      thumbs.clear();
      hooks.toggled(false);
    },
    isOpen: () => !root.hidden,
  };
  return screen;
}

const IDENTITY_T: Transform = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
