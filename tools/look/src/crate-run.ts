// pnpm crate-run [set]: a crate's Build it, end to end, as a person does it, in a headless Chrome (no window). Buys a
// set with no twin (default 60052, the Cargo Train) through the treasurer, so it arrives as a crate; selects the crate
// and presses Build it; builds a few parts from the set's own parts in the tray with the mouse (a plate on the mat, a
// brick on the plate, a third beside), checking the tray's counts go down; then Done, and checks the build has taken
// the crate's place in town. Screenshots to artifacts/crate-run/<set>/. A throwaway browser profile; the free build it
// saves is removed from data/ again afterwards (data/sets/<set>.parts.json, the set's parts list, is kept).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import { CHROME_ARGS, repoRoot, webRoot } from "./shared.ts";

const VIEW = { width: 1600, height: 900 };
const SETS: Record<string, string> = { "60052": "Cargo Train" };

type Tray = Awaited<ReturnType<NonNullable<NonNullable<typeof window.__game>["builder"]["setTray"]>>>;
const leftOf = (tray: Tray, ldraw: string, colour: number): number | undefined =>
  tray?.groups.flatMap((g) => g.parts).find((p) => p.ldraw === ldraw && p.colour === colour)?.left;

async function frames(page: Page, n = 20): Promise<void> {
  await page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  }, n);
}

/** Clicks a part in the tray's group, as a person does: the group's tab, then the part. */
async function pickFromTray(page: Page, group: string, ldraw: string, colour: number): Promise<void> {
  await page.locator(".builder .tabs:not(.source) button", { hasText: group }).first().click();
  await page.locator(`.builder .bin button[data-ldraw="${ldraw}"][data-colour="${colour}"]`).first().click();
  await page.waitForTimeout(400);
}

/** Moves the mouse to a point and clicks there once the ghost shows green; says whether it went on. */
async function putOnAt(page: Page, at: { x: number; y: number }): Promise<boolean> {
  const before = (await page.evaluate(() => window.__game?.builder.parts())) ?? 0;
  for (const [dx, dy] of [
    [0, 0],
    [6, 0],
    [-6, 0],
    [0, 6],
    [0, -6],
  ] as const) {
    await page.mouse.move(at.x + dx, at.y + dy, { steps: 4 });
    for (let i = 0; i < 40; i++) {
      if ((await page.evaluate(() => window.__game?.builder.ghost())) !== undefined) break;
      await page.waitForTimeout(50);
    }
    if ((await page.evaluate(() => window.__game?.builder.ghost())) === undefined) continue;
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(300);
    if (((await page.evaluate(() => window.__game?.builder.parts())) ?? 0) > before) return true;
  }
  return false;
}

async function main(): Promise<void> {
  const set = process.argv[2] ?? "60052";
  const name = SETS[set] ?? `Set ${set}`;
  const outDir = join(repoRoot, "artifacts/crate-run", set);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const freeDir = join(repoRoot, "data/assemblies/free");
  const before = new Set(existsSync(freeDir) ? readdirSync(freeDir) : []);
  const server = await createServer({ root: webRoot, logLevel: "warn", server: { port: 5197, strictPort: false } });
  await server.listen();
  const baseUrl = server.resolvedUrls?.local[0];
  if (baseUrl === undefined) throw new Error("Vite did not report a local URL");
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: CHROME_ARGS });
  const errors: string[] = [];
  const problems: string[] = [];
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
    await page.evaluate(() => window.__game?.reset());
    await page.addStyleTag({ content: ".front, .confetti { display:none !important; }" });

    // Buy the set (made-up figures, in this throwaway profile only): with no twin, it arrives as a crate.
    await page.evaluate(() => window.__game?.openTreasurer());
    const drawer = page.locator(".treasurer");
    const money = drawer.locator("form").filter({ has: page.locator('input[name="amount"]') });
    await money.locator('input[name="amount"]').fill("100");
    await money.locator('button[type="submit"]').click();
    const form = drawer.locator("form").filter({ has: page.locator('input[name="number"]') });
    for (const [field, value] of Object.entries({
      number: set,
      theme: "City",
      name,
      price: "50",
      value: "60",
      date: "2026-11-01",
    }))
      await form.locator(`input[name="${field}"]`).fill(value);
    await form.locator('button[type="submit"]').click();
    await drawer.locator("header button").click();
    await page.waitForTimeout(300);
    const crate = await page.evaluate((s) => {
      const g = window.__game;
      const b = Object.values(g?.state().builds ?? {}).find((x) => x.id.endsWith("-crate") && x.name === s);
      if (!g || !b) return undefined;
      if (!Object.values(g.state().placements).some((p) => p.build === b.id)) {
        // Put down well inside the town, as a person would (the first free spot is at its corner): the free spot
        // nearest the middle, trying outwards.
        g.startPlacing(b.id);
        let placed = false;
        for (let r = 0; r <= 160 && !placed; r += 8) {
          for (const [dx, dz] of [
            [r, 0],
            [-r, 0],
            [0, r],
            [0, -r],
            [r, r],
            [-r, -r],
            [r, -r],
            [-r, r],
          ] as const) {
            g.hover(dx, dz);
            if (g.commit().ok) {
              placed = true;
              break;
            }
          }
        }
        if (!placed) {
          const spot = g.spotFor(b.id);
          if (spot === undefined) return undefined;
          g.hover(spot.x, spot.z);
          g.commit();
        }
      }
      const p = Object.values(g.state().placements).find((x) => x.build === b.id);
      return p === undefined ? undefined : { build: b.id, placement: p.id, at: g.centreOf(p.id) };
    }, name);
    if (crate === undefined || crate.at === undefined) throw new Error(`${set} did not arrive as a crate in town`);
    await page.evaluate((c) => window.__game?.select(c), crate.placement);
    await page.evaluate((c) => window.__game?.lookAt(c.x, c.z, 70, 30, 35), crate.at);
    await frames(page, 30);
    await page.screenshot({ path: join(outDir, "1-crate-selected.png") });

    // Build it: the Build screen opens for the set, its own parts in the tray.
    await page.locator("button", { hasText: "Build it" }).first().click();
    await page.waitForFunction(() => window.__game?.builder.setTray() !== undefined, null, { timeout: 120_000 });
    await page.waitForTimeout(800);
    const tray = await page.evaluate(() => window.__game?.builder.setTray());
    const kinds = tray?.groups.reduce((n, g) => n + g.parts.length, 0) ?? 0;
    const pieces = tray?.groups.reduce((n, g) => n + g.parts.reduce((k, p) => k + p.qty, 0), 0) ?? 0;
    console.log(
      `tray: ${tray?.source}, ${kinds} kinds, ${pieces} pieces in ${tray?.groups.map((g) => g.group).join(", ")}`,
    );
    console.log(`picker: "${await page.locator(".builder select.book option:checked").textContent()}"`);
    if (tray?.source !== "set") problems.push(`the tray opened on the ${tray?.source}, not the set's parts`);
    await page.screenshot({ path: join(outDir, "2-build-it-tray.png") });

    // The set's own parts, by mouse: the biggest plate it has on the mat, a brick on it, and another beside.
    const plates = tray?.groups.find((g) => g.group === "Plates")?.parts ?? [];
    const bricks = tray?.groups.find((g) => g.group === "Bricks")?.parts ?? [];
    const plate = plates.find((p) => /^30(20|34|35|36|32)$|^3795$|^3958$/.test(p.ldraw)) ?? plates[0];
    const brick = bricks.find((p) => /^300[1-4]$|^3010$/.test(p.ldraw)) ?? bricks[0];
    if (plate === undefined || brick === undefined) throw new Error("the set has no plate or brick to try");
    const canvas = await page.locator(".builder canvas").boundingBox();
    const mid = {
      x: (canvas?.x ?? 0) + (canvas?.width ?? VIEW.width) * 0.58,
      y: (canvas?.height ?? VIEW.height) * 0.55,
    };

    await pickFromTray(page, "Plates", plate.ldraw, plate.colour);
    if (!(await putOnAt(page, mid))) problems.push(`the ${plate.ldraw} plate didn't go on the mat`);
    await page.evaluate(() => window.__game?.builder.frameAll());
    await page.waitForTimeout(500);
    const afterPlate = await page.evaluate(() => window.__game?.builder.setTray());
    console.log(
      `plate ${plate.ldraw}/${plate.colour}: ${plate.left} left before, ${leftOf(afterPlate, plate.ldraw, plate.colour)} after`,
    );
    if (leftOf(afterPlate, plate.ldraw, plate.colour) !== plate.left - 1)
      problems.push("the plate's count didn't go down");

    await pickFromTray(page, "Bricks", brick.ldraw, brick.colour);
    const top = await page.evaluate(() => {
      const b = window.__game?.builder;
      const first = b?.placed()[0];
      return first === undefined
        ? undefined
        : b?.screenOf([first.transform[0] ?? 0, first.transform[1] ?? 0, first.transform[2] ?? 0]);
    });
    if (top === undefined || !(await putOnAt(page, top)))
      problems.push(`the ${brick.ldraw} brick didn't go on the plate`);
    const afterBrick = await page.evaluate(() => window.__game?.builder.setTray());
    console.log(
      `brick ${brick.ldraw}/${brick.colour}: ${brick.left} left before, ${leftOf(afterBrick, brick.ldraw, brick.colour)} after`,
    );
    if (leftOf(afterBrick, brick.ldraw, brick.colour) !== brick.left - 1)
      problems.push("the brick's count didn't go down");
    // Another of the same brick, beside the first on the plate (the brick is still in hand unless the box ran out).
    if ((leftOf(afterBrick, brick.ldraw, brick.colour) ?? 0) > 0) {
      const beside = await page.evaluate(() => {
        const b = window.__game?.builder;
        const first = b?.placed()[0];
        return first === undefined
          ? undefined
          : b?.screenOf([(first.transform[0] ?? 0) - 30, first.transform[1] ?? 0, (first.transform[2] ?? 0) + 20]);
      });
      if (beside === undefined || !(await putOnAt(page, beside))) problems.push("a second brick didn't go on beside");
    }
    await page.evaluate(() => window.__game?.builder.frameAll());
    await page.waitForTimeout(600);
    const built = await page.evaluate(() => window.__game?.builder.parts());
    console.log(`built: ${built} parts`);
    await page.screenshot({ path: join(outDir, "3-built-from-the-box.png") });
    // The loose bin is still there beside the set's parts.
    await page.locator(".builder .source button", { hasText: "Loose bin" }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(outDir, "4-loose-bin.png") });
    await page.locator(".builder .source button", { hasText: "This set's parts" }).click();

    // Done: saved, baked, and it takes the crate's place.
    await page.locator(".builder .bar button", { hasText: "Done" }).click();
    await page.waitForEvent("load", { timeout: 180_000 });
    await page.waitForFunction(() => window.__game?.ready === true, null, { timeout: 60_000 });
    await page.waitForTimeout(1500);
    const after = await page.evaluate((c) => {
      const g = window.__game;
      const b = g?.state().builds[c.build];
      const p = Object.values(g?.state().placements ?? {}).find((x) => x.build === c.build);
      return {
        model: b?.model,
        set: b?.set,
        placed: p !== undefined,
        same: p?.id === c.placement,
        at: p ? g?.centreOf(p.id) : undefined,
      };
    }, crate);
    console.log(`after Done: ${JSON.stringify(after)}`);
    if (after.model === undefined || !after.model.includes("free-"))
      problems.push("the crate wasn't replaced by the build");
    if (!after.placed) problems.push("the build isn't in town");
    // Storage's "Your builds" doesn't offer it again: it is in town already, as the crate's build.
    const offered = await page.locator(".hud.storage .card", { hasText: name }).count();
    if (offered > 0) problems.push(`storage still offers "${name}" as a free build to bring to town`);
    const where = after.at ?? crate.at;
    await page.evaluate(() => window.__game?.select(undefined));
    // Close on the new build: it is small (a few parts), so the camera comes in to it.
    await page.evaluate((c) => window.__game?.lookAt(c.x, c.z, 34, 30, 50), where);
    await frames(page, 40);
    await page.screenshot({ path: join(outDir, "5-in-the-crate's-place.png") });
  } finally {
    await browser.close();
    await server.close();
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
  for (const p of problems) console.log(`PROBLEM: ${p}`);
  if (problems.length > 0 || errors.length > 0) process.exitCode = 1;
  console.log(`screenshots in ${outDir}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
