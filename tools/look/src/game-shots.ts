// pnpm game-shots: opens the game (mayor mode) in Chrome on the real GPU, starts a fresh town,
// walks through placing a build, and writes screenshots to artifacts/game/. For looking, not timing.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import { CHROME_ARGS, repoRoot, VIEWPORT, webRoot } from "./shared.ts";

const outDir = join(repoRoot, "artifacts/game");

async function frames(page: Page, n = 20): Promise<void> {
  await page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  }, n);
}

async function main(): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  const server = await createServer({ root: webRoot, logLevel: "warn", server: { port: 5197, strictPort: false } });
  await server.listen();
  const baseUrl = server.resolvedUrls?.local[0];
  if (baseUrl === undefined) throw new Error("Vite did not report a local URL");
  const browser = await chromium.launch({ channel: "chrome", headless: false, args: CHROME_ARGS });
  try {
    const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 2 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.goto(baseUrl);
    await page.waitForFunction(() => window.__game?.ready === true || window.__lookError !== undefined, null, {
      timeout: 60_000,
    });
    const failed = await page.evaluate(() => window.__lookError);
    if (failed !== undefined) throw new Error(`game failed to load: ${failed}`);
    await page.evaluate(() => window.__game?.reset());
    // The grand-opening front page would cover the clicks this script makes.
    await page.addStyleTag({ content: ".front, .confetti { display:none !important; }" });
    await frames(page, 30);
    await page.screenshot({ path: join(outDir, "1-empty-town.png") });

    // Buy two sets through the treasurer's forms (made-up figures, in this throwaway profile only):
    // 60009 has a twin, so its five builds arrive; 60052 has none, so it arrives as a crate.
    await page.evaluate(() => window.__game?.openTreasurer());
    const drawer = page.locator(".treasurer");
    const submit = async (form: string, values: Record<string, string>) => {
      const f = drawer
        .locator("form")
        .filter({ has: page.locator(`input[name="${form}"]`) })
        .first();
      for (const [name, value] of Object.entries(values)) await f.locator(`input[name="${name}"]`).fill(value);
      await f.locator('button[type="submit"]').click();
    };
    // With a catalogue in data/catalogue, typing a set number fills in its name.
    const addForm = drawer.locator("form").filter({ has: page.locator('input[name="number"]') });
    const numberField = addForm.locator('input[name="number"]');
    await numberField.fill("60009");
    await numberField.press("Tab");
    console.log(`catalogue autofill: "${await addForm.locator('input[name="name"]').inputValue()}"`);
    await addForm.locator('input[name="name"]').fill("");
    await addForm.locator('input[name="theme"]').fill("");
    await numberField.fill("");
    await submit("amount", { amount: "200" });
    await submit("number", {
      number: "60009",
      theme: "City",
      name: "Helicopter Arrest",
      price: "24.99",
      value: "45",
      date: "2026-10-01",
    });
    await submit("number", {
      number: "60052",
      theme: "City",
      name: "Cargo Train",
      price: "120",
      value: "190",
      date: "2026-10-03",
    });
    await submit("share", { name: "Fire Station", price: "79.99", share: "75%" });
    // A bundle of two sets for £150, split by value (30 and 90): £37.50 and £112.50. Both arrive.
    const bundleForm = drawer.locator("form").filter({ has: page.locator('textarea[name="lines"]') });
    await bundleForm.locator("textarea").fill("90001, Little Shed, 30\n90002, Big Barn, 90");
    await bundleForm.locator('input[name="price"]').fill("150");
    await bundleForm.locator('button[type="submit"]').click();
    const bundled = await page.evaluate(() =>
      [...document.querySelectorAll(".treasurer .set")]
        .filter((s) => /Little Shed|Big Barn/.test(s.textContent ?? ""))
        .map((s) => s.querySelector(".figures")?.textContent ?? ""),
    );
    console.log(`bundle: ${JSON.stringify(bundled)}`);
    await drawer.locator("header button").click();
    await page.waitForTimeout(300); // the drawer slides out

    // The checker's free builds wait under "Your builds"; bring each one to town.
    // Storage re-renders after each one, so always click the first button left.
    const bring = page.getByRole("button", { name: "Bring to town" });
    while ((await bring.count()) > 0) await bring.first().click();
    console.log(
      `free builds brought: ${await page.evaluate(() => Object.keys(window.__game?.state().builds ?? {}).filter((id) => id.startsWith("free-")).length)}`,
    );

    // Put every build but the last out on its first free spot, the way a click would.
    const left = await page.evaluate(() => {
      const g = window.__game;
      if (!g) throw new Error("no game");
      const placed = () => new Set(Object.values(g.state().placements).map((p) => p.build));
      const waiting = Object.values(g.state().builds).filter((b) => !placed().has(b.id));
      for (const build of waiting.slice(0, -1)) {
        // The first turn it fits at, as Place does.
        const turns = ([0, 1, 2, 3] as const).find((t) => g.spotFor(build.id, t) !== undefined);
        const spot = turns === undefined ? undefined : g.spotFor(build.id, turns);
        if (!spot || turns === undefined) throw new Error(`${build.id} fits nowhere`);
        g.startPlacing(build.id);
        for (let i = 0; i < turns; i++) g.turn();
        g.hover(spot.x, spot.z);
        const r = g.commit();
        if (!r.ok) throw new Error(`${build.id}: ${r.reason}`);
      }
      return waiting.at(-1)?.id;
    });
    await page.evaluate(() => window.__game?.select(undefined));
    await page.evaluate(() => window.__game?.lookAt(0, 0, 330));
    await page.screenshot({ path: join(outDir, "2-arrived-as-crates.png") });
    // Close up on a crate: its sides show the set's picture, number and name.
    const crate = await page.evaluate(() => {
      const g = window.__game;
      const p = Object.values(g?.state().placements ?? {}).find((x) => x.build.endsWith("-crate"));
      return p ? g?.centreOf(p.id) : undefined;
    });
    if (crate) {
      await page.evaluate((c) => window.__game?.lookAt(c.x, c.z, 45, 20, 20), crate);
      await frames(page, 40);
      await page.screenshot({ path: join(outDir, "2b-crate-close.png") });
    }

    // The last one with the real mouse: Place (which puts it on the first free spot and looks
    // there), move over a spot core says fits, click.
    await page.locator(".storage button").first().click();
    await frames(page);
    const target = await page.evaluate((id) => {
      const g = window.__game;
      const spot = g && id ? g.spotFor(id) : undefined;
      return spot && g ? g.screenOf(spot.x, spot.z) : undefined;
    }, left);
    if (target === undefined) throw new Error("no spot for the last build");
    await page.mouse.move(target.x - 30, target.y - 20);
    await page.mouse.move(target.x, target.y, { steps: 5 });
    await frames(page);
    await page.screenshot({ path: join(outDir, "3-mouse-placing.png") });
    await page.mouse.click(target.x, target.y);
    await frames(page);

    // Parts: the Cargo Train is missing pieces; one merged order, its files, and a loose-bin find.
    await page.evaluate(() => window.__game?.openParts());
    const parts = page.locator(".parts");
    const addMissing = async (set: number, values: Record<string, string>) => {
      const f = parts.locator(".setbox").nth(set).locator("form");
      for (const [name, value] of Object.entries(values)) await f.locator(`input[name="${name}"]`).fill(value);
      await f.locator('button[type="submit"]').click();
    };
    await addMissing(1, { part: "3001", colour: "4 · Red", quantity: "2", element: "300121", blColour: "5" });
    await addMissing(1, { part: "3020", colour: "Black", quantity: "1", element: "302026", blColour: "11" });
    await addMissing(0, { part: "3020", colour: "0 · Black", quantity: "1" });
    await frames(page);
    await page.screenshot({ path: join(outDir, "4a-parts.png") });
    for (const [label, file] of [
      ["Pick a Brick CSV", "pick-a-brick.csv"],
      ["Pick a Brick JSON", "pick-a-brick.json"],
      ["BrickLink wanted list", "wanted-list.xml"],
    ] as const) {
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        parts.getByRole("button", { name: label }).click(),
      ]);
      await download.saveAs(join(outDir, file));
    }
    const record = parts.locator("form.row");
    await record.locator('input[name="cost"]').fill("3.40");
    await record.locator('button[type="submit"]').click();
    const loose = parts.locator("form.line").last();
    await loose.locator('input[name="part"]').fill("3020");
    await loose.locator('input[name="colour"]').fill("0 · Black");
    await loose.locator('button[type="submit"]').click();
    await frames(page);
    await page.screenshot({ path: join(outDir, "4b-parts-after-find.png") });
    await parts.locator("header button").click();
    await page.waitForTimeout(300); // the drawer slides out

    // Checked: 60009 is complete (its twin shows), 60052 is listed for sale (a sign).
    await page.evaluate(() => window.__game?.openTreasurer());
    await drawer.locator(".set").nth(1).locator("select").selectOption("listed");
    // 60009's one missing piece came from the loose bin, so it is already complete.
    await drawer.locator("header button").click();
    await page.waitForTimeout(300); // the drawer slides out
    await page.evaluate(() => window.__game?.select(undefined));
    await frames(page);
    await page.screenshot({ path: join(outDir, "4-checked-and-listed.png") });

    // In, on and beside: through the house's panel, the chest goes in, the car into the garage,
    // and the boat moors at the pier.
    const house = await page.evaluate(() => {
      const g = window.__game;
      const p = Object.values(g?.state().placements ?? {}).find((x) => x.build.endsWith("-b3m1"));
      if (p) g?.select(p.id);
      return p ? g?.centreOf(p.id) : undefined;
    });
    if (house) {
      const panel = page.locator(".selection");
      const use = async (label: string, buildSuffix: string) => {
        const line = panel.locator(".put").filter({ has: page.getByRole("button", { name: label }) });
        const value = await line
          .locator("option")
          .evaluateAll(
            (os, suffix) => os.map((o) => (o as HTMLOptionElement).value).find((v) => v.endsWith(suffix)),
            buildSuffix,
          );
        if (value === undefined) {
          console.log(`${label} ${buildSuffix}: not offered`);
          return;
        }
        await line.locator("select").selectOption(value);
        await line.getByRole("button", { name: label }).click();
        await page.waitForFunction(
          () => (document.querySelector(".toast") as HTMLElement | null)?.style.opacity === "1",
        );
        console.log(`${label} ${buildSuffix}: ${await page.locator(".toast").textContent()}`);
        await page.waitForTimeout(300);
      };
      await use("Put in", "-b1m2");
      await use("Put in", "-b1m3");
      await use("Moor here", "-b1m4");
      const parked = await page.evaluate(() => Object.keys(window.__game?.state().parked ?? {}));
      console.log(`parked: ${JSON.stringify(parked)}`);
      await page.evaluate((c) => window.__game?.lookAt(c.x, c.z, 70, 200, 30), house);
      await frames(page, 40);
      await page.screenshot({ path: join(outDir, "4e-in-and-moored.png") });
      await page.evaluate((c) => window.__game?.lookAt(c.x, c.z, 70, 20, 30), house);
      await frames(page, 40);
      await page.screenshot({ path: join(outDir, "4f-in-and-moored-back.png") });
      await page.evaluate((c) => window.__game?.lookAt(c.x, c.z, 90, 0, 89), house);
      await frames(page, 40);
      await page.screenshot({ path: join(outDir, "4g-in-and-moored-top.png") });
    }

    // Double-click the helicopter to open it: close up, brick by brick, with what it is.
    const heli = await page.evaluate(() => {
      const g = window.__game;
      const p = Object.values(g?.state().placements ?? {}).find((x) => x.build.endsWith("-b2m1"));
      const c = p ? g?.centreOf(p.id) : undefined;
      return c && g ? g.screenOf(c.x, c.z) : undefined;
    });
    if (heli) {
      await page.mouse.dblclick(heli.x, heli.y);
      await frames(page, 40);
      await page.screenshot({ path: join(outDir, "4d-opened.png") });
      await page.keyboard.press("Escape");
      await frames(page);
    }

    // Missing pieces show on the build itself: blueprint ghosts and a tag of how many to find.
    await page.evaluate(() => window.__game?.openParts());
    await addMissing(0, { part: "98283", colour: "84", quantity: "4" });
    await addMissing(0, { part: "3005", colour: "72", quantity: "2" });
    // With Rebrickable's element catalogue in data/catalogue, rows pasted from a spreadsheet (element
    // ID first, quantity last) become missing lines. 43723 is a variant letter off the model's 43723a.
    const box = parts.locator(".setbox").nth(0);
    await box.locator("summary").click();
    await box
      .locator("textarea")
      .fill(
        "Element ID\tDescription\tQty\n4179875\tWedge plate 3x2 left, white\t1\n4170457\tWheel rim 11x12, white\t4",
      );
    await box.getByRole("button", { name: "Add rows" }).click();
    await page.waitForFunction(() => (document.querySelector(".toast") as HTMLElement | null)?.style.opacity === "1");
    console.log(`pasted rows: ${await page.locator(".toast").textContent()}`);
    await frames(page);
    await page.screenshot({ path: join(outDir, "4c-parts-pasted.png") });
    await parts.locator("header button").click();
    await page.waitForTimeout(300); // the drawer slides out
    const b3m1 = await page.evaluate(() => {
      const g = window.__game;
      const p = Object.values(g?.state().placements ?? {}).find((x) => x.build.endsWith("-b3m1"));
      return p ? g?.centreOf(p.id) : undefined;
    });
    if (b3m1) {
      for (const azimuth of [0, 90, 180, 270]) {
        await page.evaluate(([c, a]) => window.__game?.lookAt(c.x, c.z, 70, a, 25), [b3m1, azimuth] as const);
        await frames(page, 40);
        await page.screenshot({ path: join(outDir, `5a-missing-blueprint-${azimuth}.png`) });
      }
    }
    // The pasted rows: the wheels on b1m3, the wedge (43723 matched to 43723a) on b2m1.
    for (const build of ["b1m3", "b2m1"]) {
      const centre = await page.evaluate((b) => {
        const g = window.__game;
        const p = Object.values(g?.state().placements ?? {}).find((x) => x.build.endsWith(`-${b}`));
        return p ? g?.centreOf(p.id) : undefined;
      }, build);
      if (centre === undefined) continue;
      const ghosts = await page.evaluate((b) => window.__game?.missingCount(`s0-${b}`), build);
      console.log(`${build}: ${ghosts} part(s) drawn as missing`);
      await page.evaluate((c) => window.__game?.lookAt(c.x, c.z, 45, 219, 40), centre);
      await frames(page, 40);
      await page.screenshot({ path: join(outDir, `5b-pasted-${build}.png`) });
    }

    // A closer look, then sell 60009: its builds stay in town, marked sold.
    await page.evaluate(() => window.__game?.openTreasurer());
    await drawer.locator(".set").nth(0).locator("button", { hasText: "Sell" }).click();
    await submit("fees", { price: "52", fees: "6.50", postage: "3.20", date: "2026-10-20" });
    await frames(page);
    await page.screenshot({ path: join(outDir, "5-treasurer.png") });
    // BrickEconomy through the dev server (with no key in .env it says how to add one).
    await drawer.getByRole("button", { name: "Refresh values from BrickEconomy" }).click();
    await page.waitForFunction(() => (document.querySelector(".toast") as HTMLElement | null)?.style.opacity === "1");
    console.log(`brickeconomy: ${await page.locator(".toast").textContent()}`);
    const books = await page.evaluate(() => document.querySelector(".treasurer .tiles")?.textContent ?? "");
    console.log(`treasurer tiles: ${books}`);
    await drawer.locator("header button").click();
    await page.waitForTimeout(300); // the drawer slides out
    await page.evaluate(() => window.__game?.lookAt(-40, -20, 120));
    await page.screenshot({ path: join(outDir, "6-sold-close.png") });

    // Ground: a curved road, a pond and a park; ground under a build is refused.
    const painted = await page.evaluate(() => {
      const g = window.__game;
      if (!g) throw new Error("no game");
      const t = g.state();
      const width = t.plates.width * 8;
      const results = [g.buildRoad({ x: 60, z: 144 }, { x: 40, z: 40 }, { x: 10, z: 120 })];
      const pond: number[] = [];
      for (let tz = 50; tz < 60; tz++) for (let tx = 70; tx < 84; tx++) pond.push(tz * width + tx);
      results.push(g.paintTiles(pond, "water"));
      // Every tile: some build stands somewhere, so this one fails.
      results.push(g.paintTiles([...Array(width * t.plates.depth * 8).keys()], "sand"));
      return results;
    });
    console.log(`painting: ${JSON.stringify(painted)}`);
    await page.evaluate(() => window.__game?.lookAt(0, 0, 330));
    await page.screenshot({ path: join(outDir, "7-ground-painted.png") });
    await page.evaluate(() => window.__game?.setBrush(undefined));

    // Open the Cargo Train's crate: its generated stand-in takes its place. Making the stand-in
    // (first time only) reloads the page, which then finishes opening it.
    const crateId = await page.evaluate(
      () =>
        Object.values(window.__game?.state().builds ?? {}).find((b) => b.id.endsWith("-crate") && /Cargo/.test(b.name))
          ?.id,
    );
    if (crateId !== undefined) {
      // Selected, a crate offers Build it beside Open crate: the Build screen opens for its set.
      const cratePlacement = await page.evaluate(
        (id) => Object.values(window.__game?.state().placements ?? {}).find((p) => p.build === id)?.id,
        crateId,
      );
      await page.evaluate((p) => window.__game?.select(p), cratePlacement);
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(outDir, "7b-crate-selected.png") });
      const buildIt = page.locator("button", { hasText: "Build it" });
      if ((await buildIt.count()) > 0) {
        await buildIt.first().click();
        await page.waitForTimeout(1500);
        const name = await page.locator(".builder .bar input").inputValue();
        console.log(`Build it: the Build screen opened for "${name}"`);
        await page.screenshot({ path: join(outDir, "7c-crate-build-it.png") });
        await page.locator(".builder .bar button", { hasText: "Close" }).click();
      } else console.log("Build it: no button on the selected crate");
      await page.evaluate(() => window.__game?.select(undefined));
      await page.evaluate((id) => window.__game?.unpack(id), crateId).catch(() => undefined);
      const deadline = Date.now() + 180_000;
      let opened = false;
      while (!opened && Date.now() < deadline) {
        opened = await page
          .evaluate((id) => window.__game?.state().builds[id]?.model !== undefined, crateId)
          .catch(() => false);
        if (!opened) await page.waitForTimeout(500);
      }
      if (!opened) {
        console.error("the crate never opened");
        process.exitCode = 1;
      } else {
        // If the stand-in could not stay where the crate stood, it waits to be placed: put it on its first spot.
        const where = await page.evaluate((id) => {
          const g = window.__game;
          if (!g) return undefined;
          const placed = Object.values(g.state().placements).find((p) => p.build === id);
          if (placed === undefined) {
            g.cancel();
            const spot = g.spotFor(id);
            if (spot) {
              g.startPlacing(id);
              g.hover(spot.x, spot.z);
              g.commit();
            }
          }
          const p = Object.values(g.state().placements).find((x) => x.build === id);
          g.select(undefined);
          return p ? g.centreOf(p.id) : undefined;
        }, crateId);
        console.log(
          `opened crate: ${JSON.stringify(await page.evaluate((id) => window.__game?.state().builds[id], crateId))}`,
        );
        if (where) {
          await page.evaluate((c) => window.__game?.lookAt(c.x, c.z, 70, 30, 30), where);
          await frames(page, 40);
          await page.screenshot({ path: join(outDir, "8-crate-opened.png") });
        }
      }
    }

    const summary = await page.evaluate(() => {
      const s = window.__game?.state();
      return s
        ? {
            placements: Object.keys(s.placements).length,
            parked: Object.keys(s.parked ?? {}).length,
            builds: Object.keys(s.builds).length,
          }
        : undefined;
    });
    console.log(`game: ${JSON.stringify(summary)}; screenshots in ${outDir}`);
    // Every build is out in town, either placed or parked in another.
    if (summary === undefined || summary.placements + summary.parked !== summary.builds) {
      console.error("not every build ended up placed");
      process.exitCode = 1;
    }
    if (errors.length > 0) {
      console.error(`page errors:\n  ${errors.join("\n  ")}`);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
