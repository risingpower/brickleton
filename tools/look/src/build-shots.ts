// pnpm build-shots: the Build screen in a headless Chrome, so no window comes up. Builds a little house
// from the loose bin (walls, windows, a roof), shows the part in hand snapping where it is pointed, saves it as a free
// build, and puts it in town. Then, if pnpm import-reader has written 60009's steps, builds the start of one of its
// models step by step (the parts each step asks for, where the reader's twin has them) and closes without saving.
// Screenshots to artifacts/build/. A throwaway browser profile; the free build it saves is removed from data/ again
// afterwards. For looking, not timing. (pnpm build-run builds a whole model by mouse and keys.)
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import { CHROME_ARGS, repoRoot, webRoot } from "./shared.ts";

const outDir = join(repoRoot, "artifacts/build");
const VIEW = { width: 1600, height: 900 };

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const QUARTER = [0, 0, 1, 0, 1, 0, -1, 0, 0];
const HALF = [-1, 0, 0, 0, 1, 0, 0, 0, -1];
const at = (x: number, y: number, z: number, r = I): number[] => [x, y, z, ...r];

// LDraw units, -Y up. A 4 x 8 plate; two courses of bricks round its edge with two windows at the front; a 4 x 8
// plate on top; a roof of 45° slopes, front and back.
const RED = 4;
const WHITE = 15;
const HOUSE: readonly [string, number, number[]][] = [
  ["3035", 2, at(0, -8, 0)],
  ...[-32, -56].flatMap((y): [string, number, number[]][] => [
    ["3008", RED, at(0, y, -30)],
    ["3004", RED, at(-60, y, 30)],
    ["3004", RED, at(60, y, 30)],
    ["3004", RED, at(-70, y, 0, QUARTER)],
    ["3004", RED, at(70, y, 0, QUARTER)],
  ]),
  ["60592", WHITE, at(-20, -56, 30)],
  ["60592", WHITE, at(20, -56, 30)],
  ["3035", 72, at(0, -64, 0)],
  ...[-60, -20, 20, 60].flatMap((x): [string, number, number[]][] => [
    ["3039", 1, at(x, -88, -10)],
    ["3039", 1, at(x, -88, 10, HALF)],
  ]),
];

async function frames(page: Page, n = 20): Promise<void> {
  await page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  }, n);
}

async function main(): Promise<void> {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const freeDir = join(repoRoot, "data/assemblies/free");
  const before = new Set(existsSync(freeDir) ? readdirSync(freeDir) : []);
  const server = await createServer({ root: webRoot, logLevel: "warn", server: { port: 5199, strictPort: false } });
  await server.listen();
  const baseUrl = server.resolvedUrls?.local[0];
  if (baseUrl === undefined) throw new Error("Vite did not report a local URL");
  // Headless: no window comes up on the screen (it is for looking, not timing).
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: CHROME_ARGS });
  const errors: string[] = [];
  try {
    const page = await (await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 })).newPage();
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
    await page.screenshot({ path: join(outDir, "1-empty.png") });

    // The first part by hand: picked from the tray, put down on the mat.
    await page.evaluate(() => window.__game?.builder.hold("3035", 2));
    const mid = { x: VIEW.width / 2, y: VIEW.height / 2 + 60 };
    await page.mouse.move(mid.x, mid.y);
    await page.evaluate(({ x, y }) => window.__game?.builder.aim(x, y), mid);
    await frames(page);
    await page.screenshot({ path: join(outDir, "2-first-part.png") });

    const refused: string[] = [];
    for (const [ldraw, colour, transform] of HOUSE) {
      const r = await page.evaluate(
        ({ ldraw, colour, transform }) => window.__game?.builder.add(ldraw, colour, transform),
        { ldraw, colour, transform },
      );
      if (!r?.ok) refused.push(`${ldraw} ${transform.slice(0, 3).join(",")}: ${r?.reason ?? "?"}`);
    }
    console.log(`house: ${HOUSE.length - refused.length} of ${HOUSE.length} parts on`);
    for (const line of refused) console.log(`  refused ${line}`);
    await page.evaluate(() => window.__game?.builder.frameAll());
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(outDir, "3-house.png") });

    // A chimney by hand: point at the roof's top, see where it would go, turn it, click.
    await page.evaluate(() => window.__game?.builder.hold("3005", 72));
    const top = await page.evaluate(() => window.__game?.builder.screenOf([60, -88, -10]));
    let shown = false;
    if (top !== undefined) {
      await page.mouse.move(top.x, top.y);
      shown = (await page.evaluate(({ x, y }) => window.__game?.builder.aim(x, y), top)) ?? false;
    }
    await frames(page);
    console.log(`chimney ghost shown: ${shown}`);
    await page.screenshot({ path: join(outDir, "4-ghost.png") });
    await page.evaluate(() => window.__game?.builder.click());
    await frames(page);
    console.log(`parts: ${await page.evaluate(() => window.__game?.builder.parts())}`);

    // Done: named, saved, baked; the page reloads with it in hand to place.
    await page.locator(".builder .bar input").fill("Little house");
    await page.screenshot({ path: join(outDir, "5-done.png") });
    await page.locator(".builder .bar button", { hasText: "Done" }).click();
    await page.waitForEvent("load", { timeout: 120_000 });
    await page.waitForFunction(() => window.__game?.ready === true, null, { timeout: 60_000 });
    await page.waitForTimeout(1500);
    const placed = await page.evaluate(async () => {
      const g = window.__game;
      if (!g) return "no game";
      const build = Object.values(g.state().builds).find((b) => b.name === "Little house");
      if (!build) return "not in town";
      // It arrives in hand on the nearest spot to where the camera looks: put it down there, as a click would.
      const r = g.commit();
      if (!r.ok) return r.reason ?? "refused";
      const placement = Object.values(g.state().placements).find((p) => p.build === build.id);
      const c = placement ? g.centreOf(placement.id) : undefined;
      if (c) await g.lookAt(c.x, c.z, 70);
      return "placed";
    });
    console.log(`in town: ${placed}`);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: join(outDir, "6-in-town.png") });

    // Step by step from the booklet: the first steps of 60009's model b1m3, its parts where the twin has them.
    const STEPS_SET = "60009";
    const STEPS_MODEL = "b1m3";
    const twinPath = join(repoRoot, "data/assemblies", STEPS_SET, `${STEPS_MODEL}.assembly.json`);
    if (existsSync(join(repoRoot, "data/import", STEPS_SET, "steps.json")) && existsSync(twinPath)) {
      const twin = JSON.parse(readFileSync(twinPath, "utf8")) as {
        parts: { ldraw: string; colour: number; transform: number[]; step?: string }[];
      };
      const steps = JSON.parse(readFileSync(join(repoRoot, "data/import", STEPS_SET, "steps.json"), "utf8")) as {
        models: { key: string; steps: { id: string }[] }[];
      };
      const ids = steps.models.find((m) => m.key === STEPS_MODEL)?.steps.map((st) => st.id) ?? [];
      await page.evaluate(() => window.__game?.openBuilder());
      const opened = await page.evaluate(({ set, model }) => window.__game?.builder.booklet(set, model), {
        set: STEPS_SET,
        model: STEPS_MODEL,
      });
      console.log(`booklet ${STEPS_SET} ${STEPS_MODEL}: ${opened ? "open" : "not found"}`);
      await page.waitForTimeout(1500);
      await page.screenshot({ path: join(outDir, "7-step-1.png") });
      // The twin is in the reader's frame: moved so its first part stands on the mat's studs, as a builder puts it
      // down, and up with the model whenever a part under it lifts it.
      const firstPart = twin.parts.find((p) => p.step === ids[0]);
      const offset =
        firstPart === undefined
          ? undefined
          : await page.evaluate((p) => window.__game?.builder.matOffset(p.ldraw, p.transform), firstPart);
      console.log(`twin moved onto the mat by ${JSON.stringify(offset)}`);
      const moved = async (transform: number[]): Promise<number[]> => {
        const lift = (await page.evaluate(() => window.__game?.builder.lift())) ?? 0;
        const [dx = 0, dy = 0, dz = 0] = offset ?? [];
        return [
          (transform[0] ?? 0) + dx,
          (transform[1] ?? 0) + dy - lift,
          (transform[2] ?? 0) + dz,
          ...transform.slice(3),
        ];
      };
      const putOn = async (index: number, from = 0, to = Number.POSITIVE_INFINITY): Promise<void> => {
        await page.evaluate((i) => window.__game?.builder.step(i), index);
        const wanted = twin.parts.filter((p) => p.step === ids[index]).slice(from, to);
        for (const twinPart of wanted) {
          const part = { ...twinPart, transform: await moved(twinPart.transform) };
          const r = await page.evaluate((p) => window.__game?.builder.add(p.ldraw, p.colour, p.transform), part);
          if (!r?.ok) console.log(`  step ${index + 1}: refused ${part.ldraw}: ${r?.reason ?? "?"}`);
        }
      };
      for (let i = 0; i < 3; i++) await putOn(i);
      await putOn(3, 0, 4);
      await page.evaluate(() => window.__game?.builder.frameAll());
      await page.waitForTimeout(800);
      console.log(`step 4 midway: ${JSON.stringify(await page.evaluate(() => window.__game?.builder.stepInfo()))}`);
      await page.screenshot({ path: join(outDir, "8-step-4-midway.png") });
      await putOn(3, 4);
      await page.evaluate(() => window.__game?.builder.frameAll());
      await page.waitForTimeout(800);
      console.log(`step 4 done: ${JSON.stringify(await page.evaluate(() => window.__game?.builder.stepInfo()))}`);
      await page.screenshot({ path: join(outDir, "9-step-4-done.png") });

      // Hints: on the next step with parts, a part from the tray glows where the known build has it; pointing near it
      // snaps there.
      const nextStep = ids.findIndex((id, i) => i > 3 && twin.parts.some((p) => p.step === id));
      await page.evaluate((i) => window.__game?.builder.step(i), nextStep);
      const nextTwin = twin.parts.find((p) => p.step === ids[nextStep]);
      const next = nextTwin === undefined ? undefined : { ...nextTwin, transform: await moved(nextTwin.transform) };
      if (next !== undefined) {
        await page.evaluate((p) => window.__game?.builder.hold(p.ldraw, p.colour), next);
        const glowing = await page.evaluate(() => window.__game?.builder.hints());
        // Point a little off where the twin has it: the hint should pull the ghost onto it.
        const there = await page.evaluate(
          (t) => window.__game?.builder.screenOf([t[0] ?? 0, (t[1] ?? 0) - 6, (t[2] ?? 0) + 14]),
          next.transform,
        );
        if (there !== undefined) {
          await page.mouse.move(there.x, there.y);
          await page.evaluate(({ x, y }) => window.__game?.builder.aim(x, y), there);
        }
        await frames(page);
        await page.screenshot({ path: join(outDir, "10-hints.png") });
        const before = await page.evaluate(() => window.__game?.builder.parts());
        await page.evaluate(() => window.__game?.builder.click());
        await frames(page);
        const after = await page.evaluate(() => window.__game?.builder.parts());
        console.log(
          `step 5: ${glowing} places glow for ${next.ldraw}; a click near the best one put it on: ${after === (before ?? 0) + 1}`,
        );
        await page.screenshot({ path: join(outDir, "11-hint-taken.png") });
      }
      // A step with a piece the reader couldn't read: model b1m4's first, in a new build. The tray offers what it
      // probably is.
      await page.locator(".builder .bar button", { hasText: "Close" }).click();
      await page.evaluate(() => window.__game?.openBuilder());
      await page.evaluate(({ set }) => window.__game?.builder.booklet(set, "b1m4"), { set: STEPS_SET });
      await page.waitForTimeout(1500);
      console.log(`b1m4 step 1: ${JSON.stringify(await page.evaluate(() => window.__game?.builder.stepInfo()))}`);
      await page.screenshot({ path: join(outDir, "12-unread-piece.png") });
      await page.locator(".builder .bar button", { hasText: "Close" }).click();
      await page.evaluate(() => window.__game?.openBuilder());
      await page.evaluate(({ set }) => window.__game?.builder.booklet(set, "b1m3"), { set: STEPS_SET });
      await page.waitForTimeout(1000);
      await page.screenshot({ path: join(outDir, "13-step-mode-reopened.png") });
      await page.locator(".builder .bar button", { hasText: "Close" }).click();
    } else console.log(`no steps for ${STEPS_SET} (pnpm import-reader steps ${STEPS_SET}): step-by-step shots skipped`);

    // By hand on the mat, as a person does it: drag a 1x2x2 brick from the tray onto the mat, another beside it, a
    // plate under the first (the model lifts to stand on it), and a plate on top. Then a close look at the studs.
    await page.evaluate(() => window.__game?.openBuilder());
    await page.waitForTimeout(1000);
    const tab = async (name: string): Promise<void> => {
      await page.locator(".builder .tabs button", { hasText: new RegExp(`^${name}$`) }).click();
    };
    const drag = async (title: string, target: { x: number; y: number }, shot?: string): Promise<boolean> => {
      const button = page.locator(`.builder .bin button[title="${title}"]`).first();
      const box = await button.boundingBox();
      if (box === null) return false;
      const before = (await page.evaluate(() => window.__game?.builder.parts())) ?? 0;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      for (let i = 1; i <= 12; i++) {
        await page.mouse.move(
          box.x + box.width / 2 + ((target.x - box.x - box.width / 2) * i) / 12,
          box.y + box.height / 2 + ((target.y - box.y - box.height / 2) * i) / 12,
        );
      }
      // Hold still over the spot until the ghost has worked out where it goes.
      for (let i = 0; i < 40; i++) {
        await page.waitForTimeout(100);
        await page.mouse.move(target.x + (i % 2), target.y);
      }
      if (shot !== undefined) await page.screenshot({ path: join(outDir, shot) });
      await page.mouse.up();
      await page.waitForTimeout(800);
      return ((await page.evaluate(() => window.__game?.builder.parts())) ?? 0) === before + 1;
    };
    const screenAt = async (p: [number, number, number]): Promise<{ x: number; y: number }> =>
      (await page.evaluate((q) => window.__game?.builder.screenOf(q), p)) ?? { x: 0, y: 0 };
    await tab("Bricks");
    await page.evaluate(() => window.__game?.builder.hold("3245c", 72));
    for (const p of [
      [10, 0, 10],
      [-90, 0, 50],
    ] as [number, number, number][]) {
      const q = await screenAt(p);
      await page.evaluate(({ x, y }) => window.__game?.builder.aim(x, y), q);
      const g = await page.evaluate(() => window.__game?.builder.ghost());
      console.log(`pointing at the mat at ${p.join(",")}: the ghost stands at ${g?.slice(0, 3).join(",")}`);
    }
    await page.keyboard.press("Escape");
    const first = await drag("1 x 2 x 2", await screenAt([10, 0, 10]), "14-mat-drag.png");
    const beside = await drag("1 x 2 x 2", await screenAt([10, 0, 50]));
    await page.evaluate(() => window.__game?.builder.frameAll());
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(outDir, "15-mat-two.png") });
    // Underneath: aim at the first brick's lowest edge, from the side, with a 1x2 plate in hand.
    await tab("Plates");
    await page.locator('.builder .bin button[title="1 x 2"]').first().click();
    const parts = await page.evaluate(() => window.__game?.builder.parts());
    console.log(`mat: dragged first ${first}, beside ${beside}, parts ${parts}`);
    const under = await page.evaluate(async () => {
      const b = window.__game?.builder;
      if (b === undefined) return "no builder";
      // Each way under the first brick a 1x2 plate can go (it lifts the model), else refused.
      for (const r of [
        [1, 0, 0, 0, 1, 0, 0, 0, 1],
        [0, 0, 1, 0, 1, 0, -1, 0, 0],
      ]) {
        for (const x of [0, 10, 20, -10]) {
          for (const z of [10, 0, 20, -10, 30]) {
            const res = await b.add("3023b", 15, [x, 0, z, ...r]);
            if (res.ok) return `on at ${x},${z}; lifted ${b.lift()}`;
          }
        }
      }
      return "refused";
    });
    console.log(`plate under: ${under}`);
    await page.evaluate(() => window.__game?.builder.frameAll());
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(outDir, "16-mat-under.png") });
    // On top of the first brick: its top is 48 LDU above where it stands.
    const firstBrick = (await page.evaluate(() => window.__game?.builder.placed()))?.[0]?.transform ?? [0, 0, 0];
    const brickTop: [number, number, number] = [firstBrick[0] ?? 0, (firstBrick[1] ?? 0) - 1, firstBrick[2] ?? 0];
    const topped = await drag("1 x 2", await screenAt(brickTop), "17-mat-plate-drag.png");
    const plate = (await page.evaluate(() => window.__game?.builder.placed()))?.at(-1);
    console.log(`plate dragged on top: ${topped}, at ${JSON.stringify(plate?.transform.slice(0, 3))}`);
    console.log(
      `model: ${JSON.stringify((await page.evaluate(() => window.__game?.builder.placed()))?.map((p) => [p.ldraw, ...p.transform.slice(0, 3)]))}`,
    );
    await page.evaluate(() => window.__game?.builder.frameAll());
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(outDir, "18-mat-done.png") });
    await page.locator(".builder .bar button", { hasText: "Close" }).click();
  } finally {
    await browser.close();
    await server.close();
    // Leave data/ as it was: the free build this made goes, and the free builds are baked again without it.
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
  for (const e of errors) console.log(`page error: ${e}`);
  console.log(`screenshots in ${outDir}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
