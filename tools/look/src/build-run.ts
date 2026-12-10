// pnpm build-run <set> <model> [--no-hints] [--reader-oracle] [--keep] [--verbose]: builds a model of a set on the Build screen from start to finish
// as a person does it, with the mouse and the keys only, in a headless Chrome (no window). The person's eyes are a
// known build of the model, as the booklet page shows it (the reader's hand-checked reference, else the checker's): for each part a step wants, they pick it from
// the step's tray, turn it with R, T and F until it is held the way the page shows, point where it goes, and click
// when it shows green. With hints (the default) they point at the glow that is where the page has it. Every press and
// every miss is counted, and a part that can't be put on that way is reported: the friction log of the Build screen.
// Then Done, and the build goes to town. Screenshots and the log to artifacts/build-run/<set>-<model>/. A throwaway
// browser profile; the free build it saves is removed from data/ again afterwards unless --keep. With --reader-oracle
// the glows come the live way, as from booklet-reader's checker, but asked of a stand-in that answers from the known
// build (tools/builder/src/reader-oracle.ts): the live-hint path end to end, without the real reader. A piece the
// booklet builds apart is built apart, on the mat beside the model, turned a quarter from how the model has it (as a
// person builds it the way the page draws it, not the way it goes on), then picked up whole, turned and put on.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import { CHROME_ARGS, repoRoot, webRoot } from "./shared.ts";

const VIEW = { width: 1600, height: 900 };

type M3 = readonly number[];
const mul = (a: M3, b: M3): number[] =>
  [0, 1, 2].flatMap((i) =>
    [0, 1, 2].map(
      (j) =>
        (a[i * 3] ?? 0) * (b[j] ?? 0) + (a[i * 3 + 1] ?? 0) * (b[3 + j] ?? 0) + (a[i * 3 + 2] ?? 0) * (b[6 + j] ?? 0),
    ),
  );
const clean = (m: M3): number[] => m.map((v) => Math.round(v) + 0);
// As the Build screen turns the part in hand (core's hold.ts): R about the vertical, T about the left-right axis.
const ABOUT_UP: M3 = [0, 0, 1, 0, 1, 0, -1, 0, 0];
const ABOUT_ACROSS: M3 = [1, 0, 0, 0, 0, -1, 0, 1, 0];
const pow = (m: M3, n: number): M3 => (n === 0 ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : mul(m, pow(m, n - 1)));
const KEYS: readonly [string, M3][] = [
  ["r", ABOUT_UP],
  ["Shift+R", pow(ABOUT_UP, 3)],
  ["t", ABOUT_ACROSS],
  ["Shift+T", pow(ABOUT_ACROSS, 3)],
  ["f", pow(ABOUT_ACROSS, 2)],
];
const same = (a: readonly number[], b: readonly number[], tol = 0.5): boolean =>
  a.length === b.length && a.every((v, i) => Math.abs(v - (b[i] ?? 0)) <= tol);

const transpose = (m: M3): number[] => [0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => m[i] ?? 0);
/** A transform (12 numbers, translation then rotation) after another: `a` then... `a` applied to `b`. */
const compose = (a: readonly number[], b: readonly number[]): number[] => {
  // Whole where it's near whole (a quarter turn), else as it is (a part at 45 degrees).
  const r = mul(a.slice(3), b.slice(3)).map((v) => (Math.abs(v - Math.round(v)) < 1e-3 ? Math.round(v) + 0 : v));
  const ar = a.slice(3);
  const t = [0, 1, 2].map(
    (i) =>
      (ar[i * 3] ?? 0) * (b[0] ?? 0) +
      (ar[i * 3 + 1] ?? 0) * (b[1] ?? 0) +
      (ar[i * 3 + 2] ?? 0) * (b[2] ?? 0) +
      (a[i] ?? 0),
  );
  return [...t.map((v) => Math.round(v * 1000) / 1000 + 0), ...r];
};
const inverse = (a: readonly number[]): number[] => {
  const rt = transpose(a.slice(3));
  const t = [0, 1, 2].map(
    (i) => -((rt[i * 3] ?? 0) * (a[0] ?? 0) + (rt[i * 3 + 1] ?? 0) * (a[1] ?? 0) + (rt[i * 3 + 2] ?? 0) * (a[2] ?? 0)),
  );
  return [...t, ...rt];
};
/**
 * The fewest key presses that turn a part held `from` to `to` (or none if it can't be: a mirror), both in the model's
 * frame, the model turned in the hands by `view` (the keys turn the part as it shows).
 */
function pressesFor(from: M3, to: M3, view: M3 = pow(ABOUT_UP, 0)): string[] | undefined {
  const asShown = KEYS.map(([k, m]): [string, M3] => [k, clean(mul(transpose(view), mul(m, view)))]);
  const seen = new Map<string, string[]>([[clean(from).join(), []]]);
  let frontier: [M3, string[]][] = [[clean(from), []]];
  while (frontier.length > 0) {
    const next: [M3, string[]][] = [];
    for (const [r, keys] of frontier) {
      if (same(r, to)) return keys;
      for (const [k, m] of asShown) {
        const turned = clean(mul(m, r));
        const id = turned.join();
        if (seen.has(id)) continue;
        seen.set(id, [...keys, k]);
        next.push([turned, [...keys, k]]);
      }
    }
    frontier = next;
  }
  return undefined;
}

interface TwinPart {
  readonly ldraw: string;
  readonly colour: number;
  readonly transform: number[];
  readonly step?: string;
}

interface PartLog {
  step: number;
  ldraw: string;
  colour: number;
  how: "hint" | "held" | "failed";
  keys: number;
  points: number;
  hintMs?: number;
  /** How many times the camera or the model was turned to see where it goes. */
  views?: number;
  /** It went on with the model turned over or on its side. */
  turned?: boolean;
  note?: string;
}

async function settled(page: Page): Promise<void> {
  for (let i = 0; i < 80; i++) {
    const busy = await page.evaluate(() =>
      (document.querySelector(".builder .say")?.textContent ?? "").startsWith("Looking"),
    );
    if (!busy) return;
    await page.waitForTimeout(50);
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const useHints = !process.argv.includes("--no-hints");
  const oracle = process.argv.includes("--reader-oracle");
  const keep = process.argv.includes("--keep");
  const [set = "60009", modelKey = "b1m3"] = args;
  const outDir = join(
    repoRoot,
    "artifacts/build-run",
    `${set}-${modelKey}${useHints ? "" : "-no-hints"}${oracle ? "-reader-oracle" : ""}`,
  );
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const twinPath = join(repoRoot, "data/assemblies", set, `${modelKey}.assembly.json`);
  const stepsPath = join(repoRoot, "data/import", set, "steps.json");
  if (!existsSync(twinPath) || !existsSync(stepsPath)) {
    console.log(`no known build or steps for ${set} ${modelKey}: pnpm import-reader ${set} and steps ${set} first`);
    process.exitCode = 1;
    return;
  }
  // The person's eyes: the reader's hand-checked reference build where it has one (as the booklet shows it), else the
  // build made in its checker.
  const hintsPath = join(repoRoot, "data/import", set, "hints.json");
  const reference = existsSync(hintsPath)
    ? (JSON.parse(readFileSync(hintsPath, "utf8")) as { models: { key: string; parts: TwinPart[] }[] }).models.find(
        (m) => m.key === modelKey,
      )
    : undefined;
  const twin = reference ?? (JSON.parse(readFileSync(twinPath, "utf8")) as { parts: TwinPart[] });
  const steps = JSON.parse(readFileSync(stepsPath, "utf8")) as { models: { key: string; steps: { id: string }[] }[] };
  const ids = steps.models.find((m) => m.key === modelKey)?.steps.map((st) => st.id) ?? [];

  const freeDir = join(repoRoot, "data/assemblies/free");
  const before = new Set(existsSync(freeDir) ? readdirSync(freeDir) : []);
  const stand = oracle
    ? spawn(process.execPath, [join(repoRoot, "tools/builder/src/reader-oracle.ts"), set, modelKey, "8771"], {
        stdio: "inherit",
      })
    : undefined;
  if (oracle) {
    process.env["BRICKLETON_READER_URL"] = "http://localhost:8771";
    process.env["BRICKLETON_READER_HINTS"] = "on";
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  const server = await createServer({ root: webRoot, logLevel: "warn", server: { port: 5198, strictPort: false } });
  await server.listen();
  const baseUrl = server.resolvedUrls?.local[0];
  if (baseUrl === undefined) throw new Error("Vite did not report a local URL");
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: CHROME_ARGS });
  const errors: string[] = [];
  const log: PartLog[] = [];
  const pieceLog: string[] = [];
  const started = Date.now();
  try {
    const page = await (await browser.newContext({ viewport: VIEW })).newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.goto(baseUrl);
    await page.waitForFunction(() => window.__game?.ready === true || window.__lookError !== undefined, null, {
      timeout: 60_000,
    });
    await page.evaluate(() => window.__game?.openBuilder());
    await page.waitForTimeout(1500);
    if (oracle) {
      await page.evaluate(({ s, m }) => window.__game?.builder.booklet(s, m, { reader: true }), {
        s: set,
        m: modelKey,
      });
      await page.waitForFunction(() => window.__game?.builder.reader() !== "asking", null, { timeout: 15_000 });
      console.log(`live hints: ${await page.evaluate(() => window.__game?.builder.reader())}`);
    } else await page.locator(".builder select.book").selectOption(`${set}/${modelKey}`);
    await page.waitForTimeout(1000);
    if (!useHints) await page.evaluate(() => window.__game?.builder.setHints(false));

    // The known build is in the reader's frame: moved so its first part stands where the person first puts it down.
    let offset: number[] | undefined;
    // How far pieces built apart went up to stand on parts put under them (the model didn't).
    let pieceLifts = 0;
    /** The builder's lift when the lifts were last told apart (the model's or the pieces'). */
    let liftSeen = 0;
    let liftAtPiece = 0;
    const target = async (t: TwinPart): Promise<number[]> => {
      const lift = ((await page.evaluate(() => window.__game?.builder.lift())) ?? 0) - pieceLifts;
      const [dx = 0, dy = 0, dz = 0] = offset ?? [];
      return [
        (t.transform[0] ?? 0) + dx,
        (t.transform[1] ?? 0) + dy - lift,
        (t.transform[2] ?? 0) + dz,
        ...t.transform.slice(3),
      ];
    };
    const screenAt = async (p: readonly number[]): Promise<{ x: number; y: number }> =>
      (await page.evaluate((q) => window.__game?.builder.screenOf(q as [number, number, number]), [...p])) ?? {
        x: 0,
        y: 0,
      };
    const ghostIs = async (want: readonly number[]): Promise<boolean> => {
      const g = await page.evaluate(() => window.__game?.builder.ghost());
      return g !== undefined && same(g, want);
    };
    const onScreen = (q: { x: number; y: number }): boolean =>
      q.x > 300 && q.x < VIEW.width - 20 && q.y > 20 && q.y < VIEW.height - 100;

    // A booklet piece being built apart: each copy of it the known build has (a "2x" piece has two), in the order
    // they were begun: where it stands (its frame: the known build's to the mat's, a quarter turn from the model's), its
    // parts in the order they went on, and how far pieces had gone up when it was begun.
    type Copy = { frame: number[]; twins: TwinPart[]; lift0: number };
    let copies: Copy[] = [];
    /** Which copy of the piece each of its known parts is in (parts touching one another in the known build). */
    let copyOf = new Map<TwinPart, number>();
    /** The copy (by copyOf's number) each begun copy is. */
    let begun = new Map<number, Copy>();
    /** The first step of the piece copyOf is for. */
    let copiesFor: number | undefined;
    const QUARTER = [0, 0, 0, ...ABOUT_UP];
    const apartNow = async (): Promise<boolean> =>
      (await page.evaluate(() => window.__game?.builder.pieces().apart)) !== undefined;
    /** The known build's parts of the piece on screen, sorted into the copies they make. */
    const knowCopies = async (): Promise<void> => {
      const steps = (await page.evaluate(() => window.__game?.builder.pieces().apart)) ?? [];
      const mine = twin.parts.filter((p) => steps.some((i) => ids[i] === p.step));
      const boxes = await Promise.all(
        mine.map((t) =>
          page.evaluate((g) => window.__game?.builder.boxOf(g.ldraw, g.t), { ldraw: t.ldraw, t: t.transform }),
        ),
      );
      const group = mine.map((_, i) => i);
      const root = (i: number): number => (group[i] === i ? i : root(group[i] ?? i));
      const touch = (a: number, b: number): boolean => {
        const [x, y] = [boxes[a], boxes[b]];
        return (
          x !== undefined &&
          y !== undefined &&
          [0, 1, 2].every((k) => (x[0][k] ?? 0) <= (y[1][k] ?? 0) + 0.5 && (y[0][k] ?? 0) <= (x[1][k] ?? 0) + 0.5)
        );
      };
      for (let a = 0; a < mine.length; a++) for (let b = 0; b < a; b++) if (touch(a, b)) group[root(a)] = root(b);
      const roots = [...new Set(mine.map((_, i) => root(i)))];
      copyOf = new Map(mine.map((t, i) => [t, roots.indexOf(root(i))]));
      begun = new Map();
      copies = [];
    };
    /** Where a part of the known build goes now: on its copy of the piece being built apart, else on the model. */
    const goalOf = async (t: TwinPart): Promise<number[]> => {
      const copy = begun.get(copyOf.get(t) ?? -1);
      if (copy === undefined || !(await apartNow())) return target(t);
      const up = ((await page.evaluate(() => window.__game?.builder.lift())) ?? 0) - copy.lift0;
      const g = compose(copy.frame, t.transform);
      return [g[0] ?? 0, (g[1] ?? 0) - up, ...g.slice(2)];
    };
    /** The piece in hand, built: turned and put on the model where the page has it, by its glow or by hand. */
    const attach = async (): Promise<void> => {
      const c = await page.evaluate(() => window.__game?.builder.carried());
      // The screen hands over the copies in the order they were begun.
      const copy = copies.shift();
      if (c === undefined || copy === undefined) return;
      // The lifts since the last piece went on were the pieces' own (built apart, only they go up).
      const liftNow = (await page.evaluate(() => window.__game?.builder.lift())) ?? 0;
      pieceLifts += liftNow - liftSeen;
      const pieceFrame = copy.frame;
      const pieceTwins = copy.twins;
      const goals = await Promise.all(pieceTwins.map((t) => target(t)));
      const entry = { parts: c.ids.length, glows: c.hints, keys: 0, points: 0, how: "failed" };
      const ghostRight = async (): Promise<boolean> => {
        const g = (await page.evaluate(() => window.__game?.builder.carried()))?.ghost;
        return g !== undefined && g.length === goals.length && g.every((t, i) => same(t, goals[i] ?? []));
      };
      const tries: number[][] = [];
      if (useHints && c.glowTop !== undefined) tries.push([...c.glowTop]);
      else {
        // Turned the way the model has it: the piece is held as it lay, a quarter round from that.
        const held = (await page.evaluate(() => window.__game?.builder.heldTurn())) ?? [];
        const want = clean(mul(transpose(pieceFrame?.slice(3) ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]), held));
        const keys = pressesFor(held, want) ?? [];
        for (const k of keys) await page.keyboard.press(k);
        entry.keys += keys.length;
        if (process.argv.includes("--verbose")) {
          const after = await page.evaluate(() => window.__game?.builder.heldTurn());
          console.log(
            `piece: held ${JSON.stringify(held)} want ${JSON.stringify(want)} keys ${keys.join(" ")} -> ${JSON.stringify(after)}`,
          );
        }
        // Where it goes: the points over its top and round its sides, as for a part.
        const boxes = await Promise.all(
          pieceTwins.map((t, i) =>
            page.evaluate((g) => window.__game?.builder.boxOf(g.ldraw, g.t), { ldraw: t.ldraw, t: goals[i] ?? [] }),
          ),
        );
        const lo = [0, 1, 2].map((a) => Math.min(...boxes.map((b) => b?.[0][a] ?? Infinity)));
        const hi = [0, 1, 2].map((a) => Math.max(...boxes.map((b) => b?.[1][a] ?? -Infinity)));
        const at = (a: number, f: number): number => (lo[a] ?? 0) + ((hi[a] ?? 0) - (lo[a] ?? 0)) * f;
        for (const [fx, fz] of [
          [0.5, 0.5],
          [0.3, 0.5],
          [0.7, 0.5],
          [0.5, 0.3],
          [0.5, 0.7],
        ] as const)
          tries.push([at(0, fx), (lo[1] ?? 0) - 1, at(2, fz)]);
        const midY = at(1, 0.5);
        tries.push(
          [(lo[0] ?? 0) - 1, midY, at(2, 0.5)],
          [(hi[0] ?? 0) + 1, midY, at(2, 0.5)],
          [at(0, 0.5), midY, (lo[2] ?? 0) - 1],
          [at(0, 0.5), midY, (hi[2] ?? 0) + 1],
        );
        // Then all over where it goes, as a person moves the pointer about the spot on the model.
        for (const fy of [0.25, 0.5, 0.75])
          for (const fx of [0.2, 0.5, 0.8])
            for (const fz of [0.2, 0.5, 0.8]) tries.push([at(0, fx), at(1, fy), at(2, fz)]);
      }
      await page.waitForTimeout(300);
      let done = false;
      let sawIt = 0;
      for (const p of tries) {
        const q = await screenAt(p);
        // Only where the model shows (not under the tray or the page).
        if (!onScreen(q) || !(await page.evaluate((r) => document.elementFromPoint(r.x, r.y)?.tagName === "CANVAS", q)))
          continue;
        entry.points++;
        await page.mouse.move(q.x, q.y, { steps: 3 });
        await settled(page);
        if (await ghostRight()) {
          done = true;
          break;
        }
        // Whether the search under the pointer had the place at all (else it's the pick that missed it).
        const places = (await page.evaluate(() => window.__game?.builder.carried()))?.places ?? [];
        if (places.some((t) => same(t, goals[0] ?? []))) sawIt++;
      }
      if (!done && process.argv.includes("--verbose")) {
        console.log(`piece: the place was found at ${sawIt} of ${entry.points} points`);
        const heldNow = await page.evaluate(() => window.__game?.builder.heldTurn());
        console.log(
          `piece: held ${JSON.stringify(heldNow)}, frame ${JSON.stringify(pieceFrame)}, goal ${JSON.stringify(goals[0])}`,
        );
      }
      await page.screenshot({ path: join(outDir, `piece-${pieceLog.length + 1}-held.png`) });
      let refused = "";
      if (done) {
        await page.mouse.down();
        await page.mouse.up();
        // Why, if it was refused: said at once, before the pointer's next move says what to do.
        refused = await page.evaluate(() => document.querySelector(".builder .say")?.textContent ?? "");
        await page.waitForTimeout(200);
        const after = await page.evaluate(() => window.__game?.builder.carried());
        // On: nothing in hand now, or the next copy of the piece is. A lift now is the model's, standing on it.
        const on = after === undefined || after.ids.join() !== c.ids.join();
        liftSeen = (await page.evaluate(() => window.__game?.builder.lift())) ?? 0;
        entry.how = on ? (useHints && c.glowTop !== undefined ? "glow" : "held") : "click didn't";
      }
      if (entry.how !== "glow" && entry.how !== "held") {
        const said = await page.evaluate(() => document.querySelector(".builder .say")?.textContent ?? "");
        const g = (await page.evaluate(() => window.__game?.builder.carried()))?.ghost;
        pieceLog.push(
          `piece of ${entry.parts}: couldn't put it on (${c.hintWhy ? `no glow: ${c.hintWhy}; ` : ""}${entry.how === "click didn't" ? `green, but refused: ${refused}; ` : ""}${said}; ghost ${JSON.stringify(g?.[0])}; page ${JSON.stringify(goals[0])})`,
        );
        await page.keyboard.press("Escape");
      } else
        pieceLog.push(
          `piece of ${entry.parts}: on by ${entry.how}, ${entry.glows} glows, ${entry.keys} keys, ${entry.points} points`,
        );
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(outDir, `piece-${pieceLog.length}-on.png`) });
    };

    for (let index = 0; index < ids.length; index++) {
      const info = await page.evaluate(() => window.__game?.builder.stepInfo());
      // Next steps over the rest of a piece already on the model: those steps must want nothing.
      if (info !== undefined && info.index > index) {
        const skipped = ids.slice(index, info.index);
        const missed = twin.parts.filter((p) => skipped.includes(p.step ?? ""));
        if (missed.length > 0)
          console.log(`steps ${index + 1}-${info.index}: stepped over, but they want ${missed.length} parts`);
        index = info.index;
      }
      if (info === undefined || info.index !== index) {
        console.log(`step ${index + 1}: the screen is on step ${(info?.index ?? -1) + 1}`);
        break;
      }
      // Into a piece built apart: which copies the known build has of it. Left one that never went on: the next starts
      // afresh.
      if (copies.length > 0 && !(await apartNow())) {
        pieceLog.push(`piece before step ${index + 1}: left unfinished`);
        copies = [];
        begun = new Map();
      }
      const apartSteps = await page.evaluate(() => window.__game?.builder.pieces().apart);
      if (apartSteps !== undefined && apartSteps[0] !== copiesFor) {
        copiesFor = apartSteps[0];
        await knowCopies();
      }
      const wanted = twin.parts.filter((p) => p.step === ids[index]);
      const left = [...wanted];
      for (const want of wanted) {
        const entry: PartLog = {
          step: index + 1,
          ldraw: want.ldraw,
          colour: want.colour,
          how: "failed",
          keys: 0,
          points: 0,
        };
        log.push(entry);
        if (process.argv.includes("--verbose")) {
          console.log(`${Math.round((Date.now() - started) / 1000)} s: step ${index + 1} ${want.ldraw}/${want.colour}`);
        }
        // Pick it from the step's tray (or, a piece the reader couldn't read, from its guesses).
        const button = page
          .locator(`.builder .bin button[data-ldraw="${want.ldraw}"][data-colour="${want.colour}"]`)
          .first();
        if ((await button.count()) === 0) {
          entry.note = "not in the step's tray";
          continue;
        }
        const pressed = await button.getAttribute("aria-pressed");
        if (pressed !== "true") await button.click();
        await page.waitForTimeout(150);
        const copyNo = copyOf.get(want) ?? 0;
        if (offset !== undefined && !begun.has(copyNo) && (await apartNow())) {
          // The first part of a piece built apart: on the mat beside the model, a quarter turn from how the model has
          // it. Where it lands is where the piece starts.
          // Turned a way the keys can't (a fin at 45 degrees on the model): built upright, as the page draws it.
          const turnQ = compose(QUARTER, want.transform).slice(3);
          const turnTo = turnQ.every((v) => Math.abs(v - Math.round(v)) < 1e-3) ? turnQ : [0, 0, 1, 0, 1, 0, -1, 0, 0];
          liftAtPiece = (await page.evaluate(() => window.__game?.builder.lift())) ?? 0;
          if (copies.length === 0) liftSeen = liftAtPiece;
          const held = (await page.evaluate(() => window.__game?.builder.heldTurn())) ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
          const keys = pressesFor(held, turnTo) ?? [];
          for (const k of keys) await page.keyboard.press(k);
          entry.keys += keys.length;
          const room = await page.evaluate(() => window.__game?.builder.apartRoom());
          // Each copy begun a little further along the room, clear of the one before.
          const x0 = Math.round(((room?.x ?? 200) + (room?.size ?? 0) / 2) / 20) * 20;
          const z0 = Math.round(((room?.z ?? 0) + (room?.size ?? 0) / 2 + begun.size * 100) / 20) * 20;
          await page.waitForTimeout(300);
          for (const [px, pz] of [
            [x0, z0],
            [x0 + 20, z0],
            [x0, z0 + 20],
            [x0 - 20, z0],
            [x0, z0 - 20],
            [x0 + 40, z0],
          ] as const) {
            const q = await screenAt([px, 0, pz]);
            entry.points++;
            await page.mouse.move(q.x, q.y, { steps: 3 });
            await settled(page);
            const g = await page.evaluate(() => window.__game?.builder.ghost());
            if (g !== undefined && same(g.slice(3), turnTo)) {
              await page.mouse.down();
              await page.mouse.up();
              await page.waitForTimeout(150);
              const first = (await page.evaluate(() => window.__game?.builder.placed()))?.at(-1)?.transform;
              if (first !== undefined) {
                const copy: Copy = { frame: compose(first, inverse(want.transform)), twins: [], lift0: liftAtPiece };
                begun.set(copyNo, copy);
                copies.push(copy);
              }
              break;
            }
          }
          if (!begun.has(copyNo)) {
            await page.screenshot({ path: join(outDir, `piece-${pieceLog.length + 1}-first-failed.png`) });
            const said = await page.evaluate(() => document.querySelector(".builder .say")?.textContent ?? "");
            entry.note = `no green on the mat beside the model for the piece's first part (${said})`;
            break;
          }
          begun.get(copyNo)?.twins.push(want);
          entry.how = "held";
          left.splice(left.indexOf(want), 1);
          await page.screenshot({ path: join(outDir, `piece-${pieceLog.length + 1}-first.png`) });
          continue;
        }
        if (offset === undefined) {
          // The first part: turned the way the page shows it and put down on the mat near the middle, wherever it
          // shows green. Where it lands is where the build starts.
          const held = (await page.evaluate(() => window.__game?.builder.heldTurn())) ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
          const keys = pressesFor(held, want.transform.slice(3)) ?? [];
          for (const k of keys) await page.keyboard.press(k);
          entry.keys += keys.length;
          for (const [px, pz] of [
            [0, 0],
            [20, 0],
            [0, 20],
            [-20, 0],
            [0, -20],
          ] as const) {
            const q = await screenAt([px, 0, pz]);
            entry.points++;
            await page.mouse.move(q.x, q.y, { steps: 3 });
            await settled(page);
            const g = await page.evaluate(() => window.__game?.builder.ghost());
            if (g !== undefined && same(g.slice(3), want.transform.slice(3))) {
              await page.mouse.down();
              await page.mouse.up();
              await page.waitForTimeout(150);
              const first = (await page.evaluate(() => window.__game?.builder.placed()))?.[0]?.transform;
              if (first !== undefined) offset = [0, 1, 2].map((a) => (first[a] ?? 0) - (want.transform[a] ?? 0));
              break;
            }
          }
          if (offset === undefined) {
            entry.note = "no green on the mat for the first part";
            break;
          }
          entry.how = "held";
          left.splice(left.indexOf(want), 1);
          continue;
        }
        const goal = await goalOf(want);
        if (begun.has(copyNo) && (await apartNow())) begun.get(copyNo)?.twins.push(want);
        // Hints: wait for them to glow, then point at the one where the page has it.
        let hinted = 0;
        if (useHints) {
          const t0 = Date.now();
          for (let i = 0; i < 200 && hinted === 0; i++) {
            hinted = (await page.evaluate(() => window.__game?.builder.hints())) ?? 0;
            if (hinted === 0) await page.waitForTimeout(50);
          }
          entry.hintMs = Date.now() - t0;
        }
        // Held the way the page shows it.
        const now = (await page.evaluate(() => window.__game?.builder.heldTurn())) ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
        const keys = hinted > 0 ? [] : (pressesFor(now, goal.slice(3)) ?? []);
        for (const k of keys) await page.keyboard.press(k);
        entry.keys += keys.length;
        // Where it goes: its own middle, then the points round it a person tries, then held by another stud (E).
        // Without a glow: the face it goes on, as a person points at it (under its middle, round its bottom, then its
        // sides), wiggling till it shows green where the page has it.
        const tries: number[][] = [];
        const [x = 0, y = 0, z = 0] = goal;
        const box = await page.evaluate((g) => window.__game?.builder.boxOf(g.ldraw, g.t), {
          ldraw: want.ldraw,
          t: goal,
        });
        if (hinted === 0 && box !== undefined) {
          const [lo, hi] = box;
          const at = (a: number, f: number): number => (lo[a] ?? 0) + ((hi[a] ?? 0) - (lo[a] ?? 0)) * f;
          for (const [fx, fz] of [
            [0.5, 0.5],
            [0.25, 0.5],
            [0.75, 0.5],
            [0.5, 0.25],
            [0.5, 0.75],
            [0.25, 0.25],
            [0.75, 0.75],
            [0.25, 0.75],
            [0.75, 0.25],
          ] as const) {
            tries.push([at(0, fx), (hi[1] ?? 0) + 1, at(2, fz)]);
          }
          const midY = at(1, 0.5);
          tries.push(
            [(lo[0] ?? 0) - 1, midY, at(2, 0.5)],
            [(hi[0] ?? 0) + 1, midY, at(2, 0.5)],
            [at(0, 0.5), midY, (lo[2] ?? 0) - 1],
            [at(0, 0.5), midY, (hi[2] ?? 0) + 1],
            [at(0, 0.5), (lo[1] ?? 0) - 1, at(2, 0.5)],
          );
        } else {
          for (const [dx, dy, dz] of [
            [0, 0, 0],
            [0, -6, 0],
            [0, 4, 0],
            [10, 0, 0],
            [-10, 0, 0],
            [0, 0, 10],
            [0, 0, -10],
            [0, 12, 0],
            [0, 24, 0],
          ]) {
            tries.push([x + (dx ?? 0), y + (dy ?? 0), z + (dz ?? 0)]);
          }
        }
        let done = false;
        // Not from here: turn the camera (drag on the canvas) and look again, round each side and from below.
        const orbit = async (dx: number, dy: number): Promise<void> => {
          const from = { x: VIEW.width - 260, y: VIEW.height - 200 };
          await page.mouse.move(from.x, from.y);
          await page.mouse.down();
          await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 });
          await page.mouse.up();
          await page.waitForTimeout(400);
        };
        // Not from here: turn the camera round each side, then turn the model over (V) or onto its side (Shift+V) to
        // build on its underside, as a person turns a model in their hands.
        type View = { orbit: [number, number] } | { turn: string } | undefined;
        const views: View[] =
          hinted > 0
            ? [undefined]
            : [undefined, { orbit: [300, 0] }, { orbit: [-300, 0] }, { turn: "v" }, { turn: "Shift+V" }];
        const go = async (view: View, back = false): Promise<void> => {
          if (view === undefined) return;
          if ("orbit" in view)
            await orbit(back ? -view.orbit[0] : view.orbit[0], back ? -view.orbit[1] : view.orbit[1]);
          else {
            await page.keyboard.press(view.turn);
            entry.keys++;
            await page.waitForTimeout(300);
          }
        };
        for (const view of views) {
          if (view !== undefined) {
            await go(view);
            entry.views = (entry.views ?? 0) + 1;
            // Held again the way the page shows it, as it now shows.
            const turnNow = (await page.evaluate(() => window.__game?.builder.modelTurn())) ?? [];
            const heldNow = (await page.evaluate(() => window.__game?.builder.heldTurn())) ?? [];
            const again = pressesFor(heldNow, goal.slice(3), turnNow) ?? [];
            for (const k of again) await page.keyboard.press(k);
            entry.keys += again.length;
          }
          for (let grip = 0; grip < (hinted > 0 ? 1 : 4) && !done; grip++) {
            if (grip > 0) {
              await page.keyboard.press("e");
              entry.keys++;
            }
            for (const p of tries) {
              const q = await screenAt(p);
              if (!onScreen(q)) continue;
              entry.points++;
              await page.mouse.move(q.x, q.y, { steps: 3 });
              await settled(page);
              if (await ghostIs(goal)) {
                done = true;
                break;
              }
            }
          }
          if (done) {
            if (view !== undefined) {
              // Put it on, then turn back as it was.
              const n = (await page.evaluate(() => window.__game?.builder.parts())) ?? 0;
              await page.mouse.down();
              await page.mouse.up();
              await page.waitForTimeout(100);
              if (((await page.evaluate(() => window.__game?.builder.parts())) ?? 0) === n + 1) {
                entry.how = "held";
                if ("turn" in view) entry.turned = true;
              } else entry.note = "green, but a click didn't put it on";
              left.splice(left.indexOf(want), 1);
              await go(view, true);
            }
            break;
          }
          await go(view, true);
        }
        if (done && entry.views !== undefined) continue;
        if (!done) {
          const said = await page.evaluate(() => document.querySelector(".builder .say")?.textContent ?? "");
          const g = await page.evaluate(() => window.__game?.builder.ghost());
          entry.note = `no green there (${said}; ghost ${g === undefined ? "none" : g.join(",")}; page ${goal.join(",")})`;
          // Put on as the page has it, so the run can go on (the miss is logged).
          await page.keyboard.press("Escape");
          const r = await page.evaluate((p) => window.__game?.builder.add(p.ldraw, p.colour, p.transform), {
            ldraw: want.ldraw,
            colour: want.colour,
            transform: goal,
          });
          if (!r?.ok) entry.note += `; refused as the page has it: ${r?.reason ?? "?"}`;
          left.splice(left.indexOf(want), 1);
          continue;
        }
        const n = (await page.evaluate(() => window.__game?.builder.parts())) ?? 0;
        await page.mouse.down();
        await page.mouse.up();
        await page.waitForTimeout(100);
        const after = (await page.evaluate(() => window.__game?.builder.parts())) ?? 0;
        if (after !== n + 1) {
          entry.note = "green, but a click didn't put it on";
          continue;
        }
        entry.how = hinted > 0 ? "hint" : "held";
        left.splice(left.indexOf(want), 1);
      }
      // A piece built apart, all in: it's in hand to go on. At its last step and not in hand (the tray still wants a
      // part the known build doesn't use: the reader misread it), it's picked up as a person would, by the tray.
      await page.waitForTimeout(200);
      const pieces = await page.evaluate(() => window.__game?.builder.pieces());
      if (
        (await page.evaluate(() => window.__game?.builder.carried())) === undefined &&
        pieces?.apart !== undefined &&
        pieces.apart.at(-1) === index
      ) {
        const pickUp = page.locator(".builder .bin button", { hasText: "pick it up" });
        if ((await pickUp.count()) > 0) {
          await pickUp.first().click();
          await page.waitForTimeout(300);
          pieceLog.push(`piece at step ${index + 1}: the tray still wanted parts; picked up by hand`);
        }
      }
      // Each copy in turn: the screen hands over the next once one is on.
      for (let n = 0; n < 8 && (await page.evaluate(() => window.__game?.builder.carried())) !== undefined; n++) {
        if (copies.length === 0) {
          pieceLog.push(`piece at step ${index + 1}: in hand, but not one this run built`);
          await page.keyboard.press("Escape");
          break;
        }
        await page.screenshot({ path: join(outDir, `piece-${pieceLog.length + 1}-built.png`) });
        await attach();
        await page.waitForTimeout(300);
      }
      await page.evaluate(() => window.__game?.builder.frameAll());
      await page.waitForTimeout(300);
      if (index % 5 === 4 || index === ids.length - 1) {
        await page.screenshot({ path: join(outDir, `step-${String(index + 1).padStart(2, "0")}.png`) });
      }
      const rest = await page.evaluate(() => window.__game?.builder.stepInfo());
      if ((rest?.left.length ?? 0) > 0) console.log(`step ${index + 1}: still wants ${JSON.stringify(rest?.left)}`);
      if (index + 1 < ids.length) {
        await page.locator(".builder .step button[title^='Next']").click();
        await page.waitForTimeout(150);
      }
    }
    await page.evaluate(() => window.__game?.builder.frameAll());
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(outDir, "built.png") });

    // Done: saved, baked, and in town.
    await page.locator(".builder .bar button", { hasText: "Done" }).click();
    // A piece left beside the model: Done says so first, and saves as it is when pressed again.
    await page.waitForTimeout(300);
    const warned = await page.evaluate(() => document.querySelector(".builder .say")?.textContent ?? "");
    if (warned.includes("press Done again")) {
      pieceLog.push(`Done: "${warned}"`);
      await page.locator(".builder .bar button", { hasText: "Done" }).click();
    }
    await page.waitForEvent("load", { timeout: 180_000 });
    await page.waitForFunction(() => window.__game?.ready === true, null, { timeout: 60_000 });
    await page.waitForTimeout(1500);
    const placed = await page.evaluate(async () => {
      const g = window.__game;
      if (!g) return "no game";
      const r = g.commit();
      if (!r.ok) return r.reason ?? "refused";
      const placement = Object.values(g.state().placements).at(-1);
      const c = placement ? g.centreOf(placement.id) : undefined;
      if (c) await g.lookAt(c.x, c.z, 60);
      return "placed";
    });
    console.log(`in town: ${placed}`);
    console.log(
      `placed at: ${JSON.stringify(
        await page.evaluate(() => {
          const g = window.__game;
          const p = g ? Object.values(g.state().placements).at(-1) : undefined;
          const b = p ? g?.state().builds[p.build] : undefined;
          return p && b ? { x: p.x, z: p.z, footprint: b.footprint } : undefined;
        }),
      )}`,
    );
    await page.waitForTimeout(2000);
    await page.screenshot({ path: join(outDir, "in-town.png") });
    // What moves on it came over from the reader's rig: drive (sail, fly) it a little.
    const key = await page.evaluate(() => {
      const g = window.__game;
      const placement = g ? Object.values(g.state().placements).at(-1) : undefined;
      return placement ? g?.state().builds[placement.build]?.model : undefined;
    });
    const rigFile =
      key === undefined ? undefined : join(repoRoot, "data/bake/free", `${key.split("/").at(-1)}.rig.json`);
    if (rigFile !== undefined && existsSync(rigFile)) {
      const rig = JSON.parse(readFileSync(rigFile, "utf8")) as { movers: { kind: string }[] };
      const kinds = rig.movers.map((m) => m.kind);
      console.log(`rig: ${kinds.length} movers (${[...new Set(kinds)].join(", ")})`);
    } else console.log("rig: none");
    const drive = page.locator("button", { hasText: /^(Drive|Sail|Fly)$/ });
    if ((await drive.count()) > 0) {
      await drive.first().click();
      await page.keyboard.down("w");
      await page.waitForTimeout(1500);
      await page.screenshot({ path: join(outDir, "driving.png") });
      await page.keyboard.up("w");
      await page.keyboard.press("Escape");
    }
  } finally {
    await browser.close();
    await server.close();
    stand?.kill();
    if (!keep) {
      const made = existsSync(freeDir) ? readdirSync(freeDir).filter((f) => !before.has(f)) : [];
      for (const file of made) {
        rmSync(join(freeDir, file));
        const key = file.replace(/\.assembly\.json$/, "");
        for (const ext of [".bkbm", ".full.bkbm", ".rig.json"])
          rmSync(join(repoRoot, "data/bake/free", key + ext), { force: true });
      }
      if (made.length > 0)
        spawnSync(process.execPath, [join(repoRoot, "tools/bake/src/cli.ts"), "free"], { cwd: repoRoot });
    }
  }
  const by = (how: PartLog["how"]) => log.filter((e) => e.how === how).length;
  const summary = [
    `${set} ${modelKey}${useHints ? "" : " (no hints)"}: ${log.length} parts in ${ids.length} steps, ${Math.round((Date.now() - started) / 1000)} s`,
    `  by a hint: ${by("hint")}, held and pointed: ${by("held")}, couldn't: ${by("failed")}`,
    `  key presses: ${log.reduce((s, e) => s + e.keys, 0)}, points tried: ${log.reduce((s, e) => s + e.points, 0)}, turns of the view: ${log.reduce((s, e) => s + (e.views ?? 0), 0)}, put on with the model turned over: ${log.filter((e) => e.turned).length}`,
    ...log
      .filter((e) => e.how === "failed" || e.points > 3 || e.keys > 3)
      .map(
        (e) =>
          `  step ${e.step} ${e.ldraw}/${e.colour}: ${e.how}, ${e.keys} keys, ${e.points} points${e.views ? `, ${e.views} turns of the view${e.turned ? " (model turned over)" : ""}` : ""}${e.note ? ` — ${e.note}` : ""}`,
      ),
    ...pieceLog.map((e) => `  ${e}`),
    ...errors.map((e) => `  page error: ${e}`),
  ];
  writeFileSync(join(outDir, "log.json"), `${JSON.stringify(log, null, 2)}\n`);
  writeFileSync(join(outDir, "summary.txt"), `${summary.join("\n")}\n`);
  console.log(summary.join("\n"));
  console.log(`screenshots in ${outDir}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
