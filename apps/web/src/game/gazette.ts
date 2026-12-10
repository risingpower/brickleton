// The Brickleton Gazette: a newspaper strip along the bottom of the screen, the latest headline
// from what is happening in town (a car sets off, the helicopter takes off, someone waves).
// The Brickleton Gazette, a kid-facing ticker. Headlines are written here from play's events; nothing is saved.

import type { PlayEvent } from "@brickleton/core";

const CSS = `
.gazette { position:fixed; left:50%; bottom:14px; transform:translateX(-50%); max-width:min(720px, calc(100vw - 32px));
  display:flex; align-items:baseline; gap:10px; padding:8px 14px; background:#fbf8ef; border:1px solid #d8d2bf;
  border-radius:6px; box-shadow:0 4px 16px rgba(30,35,41,.12); font:600 15px/1.3 Newsreader, Georgia, serif; color:#1e2329;
  transition:opacity .4s ease; pointer-events:none; }
.gazette b { font:700 11px/1 "Barlow Condensed", sans-serif; letter-spacing:.8px; text-transform:uppercase; color:#8a5a1f; white-space:nowrap; }
.gazette[data-hidden] { opacity:0; }
.front { position:fixed; inset:0; display:grid; place-items:center; background:rgba(30,35,41,.35); z-index:50; animation:front-in .35s ease; }
.front .page { width:min(520px, calc(100vw - 32px)); background:#fbf8ef; border:1px solid #d8d2bf; border-radius:6px; padding:18px 22px 16px;
  box-shadow:0 18px 50px rgba(30,35,41,.3); text-align:center; font-family:Newsreader, Georgia, serif; color:#1e2329; transform:rotate(-1.2deg); }
.front .mast { font:700 13px/1 "Barlow Condensed", sans-serif; letter-spacing:2px; text-transform:uppercase; color:#8a5a1f;
  border-bottom:2px solid #1e2329; padding-bottom:8px; margin-bottom:10px; }
.front h1 { font:700 40px/1 Newsreader, Georgia, serif; margin:6px 0 4px; letter-spacing:-.5px; }
.front p { font:600 18px/1.3 Newsreader, Georgia, serif; margin:6px 0 12px; }
.front img { max-width:100%; max-height:220px; border-radius:4px; border:1px solid #d8d2bf; background:#fff; }
.front button { margin-top:12px; border:0; border-radius:8px; background:#0f7b6c; color:#fff; font:600 14px Barlow, sans-serif; padding:8px 18px; cursor:pointer; }
.confetti { position:fixed; top:-12px; width:10px; height:14px; z-index:51; pointer-events:none; animation:confetti-fall linear forwards; }
@keyframes front-in { from { opacity:0; } to { opacity:1; } }
@keyframes confetti-fall { to { transform:translateY(110vh) rotate(720deg); } }
`;

export interface Gazette {
  /** Writes up whatever is worth a headline. */
  report(events: readonly PlayEvent[], nameOf: (build: string) => string): void;
  /** A front page: a set is complete and opens in town (grand opening), with confetti. */
  grandOpening(name: string, picture: string | undefined): void;
  /** A headline of the town's own: evening falls, morning comes. */
  say(text: string): void;
}

const pick = <T>(list: readonly T[], seed: number): T => list[seed % list.length] as T;
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function createGazette(): Gazette {
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.append(style);
  const strip = document.createElement("div");
  strip.className = "gazette";
  strip.dataset["hidden"] = "";
  const label = document.createElement("b");
  label.textContent = "Brickleton Gazette";
  const line = document.createElement("span");
  strip.append(label, line);
  document.body.append(strip);
  let hide: ReturnType<typeof setTimeout> | undefined;
  let last = 0;
  let count = 0;
  const show = (text: string): void => {
    // A headline starts with a capital, whoever it's about ("the policeman waves hello").
    line.textContent = capital(text);
    delete strip.dataset["hidden"];
    if (hide !== undefined) clearTimeout(hide);
    hide = setTimeout(() => {
      strip.dataset["hidden"] = "";
    }, 6000);
  };
  return {
    say: (text) => show(text),
    grandOpening(name, picture) {
      const front = document.createElement("div");
      front.className = "front";
      const page = document.createElement("div");
      page.className = "page";
      const mast = document.createElement("div");
      mast.className = "mast";
      mast.textContent = "The Brickleton Gazette · Special edition";
      const h1 = document.createElement("h1");
      h1.textContent = "Grand opening!";
      const p = document.createElement("p");
      p.textContent = `${name} is complete and opens in Brickleton today`;
      page.append(mast, h1, p);
      if (picture !== undefined) {
        const img = document.createElement("img");
        img.src = picture;
        img.alt = "";
        // A set with no picture simply has none.
        img.addEventListener("error", () => img.remove());
        page.append(img);
      }
      const done = document.createElement("button");
      done.type = "button";
      done.textContent = "Hooray!";
      page.append(done);
      front.append(page);
      document.body.append(front);
      const colours = ["#e3000b", "#ffd500", "#0055bf", "#00852b", "#fe8a18", "#ffffff"];
      const bits: HTMLElement[] = [];
      for (let i = 0; i < 60; i++) {
        const bit = document.createElement("i");
        bit.className = "confetti";
        bit.style.left = `${Math.random() * 100}vw`;
        bit.style.background = colours[i % colours.length] ?? "#ffd500";
        bit.style.animationDuration = `${2.2 + Math.random() * 1.8}s`;
        bit.style.animationDelay = `${Math.random() * 0.6}s`;
        document.body.append(bit);
        bits.push(bit);
      }
      const close = () => {
        front.remove();
        for (const b of bits) b.remove();
      };
      done.addEventListener("click", close);
      front.addEventListener("click", (event) => {
        if (event.target === front) close();
      });
      setTimeout(close, 9000);
    },
    report(events, nameOf) {
      const now = performance.now();
      for (const e of events) {
        const name = nameOf(e.build);
        count++;
        let text: string | undefined;
        if (e.type === "took-off")
          text = pick([`${name} lifts off over the town`, `Up, up and away: ${name} takes to the sky`], count);
        else if (e.type === "landed")
          text = pick([`${name} touches down safely`, `${name} is back on the ground`], count);
        else if (e.type === "wave") text = pick([`${name} waves hello`, `A cheery wave from ${name}`], count);
        else if (e.type === "honk") text = pick([`Beep beep! ${name} is off`, `${name} toots its horn`], count);
        else if (e.type === "chase")
          text = pick(
            [
              `Police chase! ${e.by === undefined ? "Everyone" : capital(nameOf(e.by))} is after ${name}`,
              `${name} speeds through town with ${e.by === undefined ? "the police" : nameOf(e.by)} in pursuit`,
            ],
            count,
          );
        else if (e.type === "smoke")
          text =
            e.engine === undefined
              ? pick(
                  [`Smoke at ${name}! Brickleton needs a fire engine`, `Smoke over ${name}: a fire engine would help`],
                  count,
                )
              : pick(
                  [
                    `Smoke at ${name}! The fire engine races to the scene`,
                    `Sirens: the fire engine is on its way to ${name}`,
                  ],
                  count,
                );
        else if (e.type === "fire-out")
          text =
            e.engine === undefined
              ? `The smoke at ${name} has cleared`
              : pick(
                  [`The fire engine saves the day at ${name}`, `All clear at ${name}, thanks to the fire engine`],
                  count,
                );
        else if (e.type === "cheer" && now - last > 15000)
          text = pick([`Crowds cheer at the grand opening`, `${name} joins the crowd at the grand opening`], count);
        else if (e.type === "set-off" && now - last > 15000)
          text = pick([`${name} heads out for a drive`, `Traffic news: ${name} is on the move`], count);
        if (text === undefined) continue;
        // Taps always make the news; the comings and goings of traffic, and the crowd's cheers, now
        // and then.
        last = now;
        show(text);
      }
    },
  };
}
