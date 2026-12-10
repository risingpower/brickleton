// Little sounds for little moments, made in the browser (no sound files): a car's horn when it
// is tapped, a siren for a chase or a fire engine, a cheerful note when someone waves, a crowd's hooray at a grand
// opening, a whoosh as a helicopter takes off, a soft one as it lands, a click for a door, a rattle of
// bricks when a car knocks something over and a thud when it runs into something it can't. On by default; the toolbar's Sound button mutes it and the
// choice is remembered on this machine.

import type { PlayEvent } from "@brickleton/core";

const KEY = "brickleton.sound";

export interface Sound {
  readonly on: () => boolean;
  toggle(): boolean;
  play(events: readonly PlayEvent[]): void;
  click(): void;
}

export function createSound(): Sound {
  let on = true;
  try {
    on = localStorage.getItem(KEY) !== "off";
  } catch {
    on = true;
  }
  let context: AudioContext | undefined;
  const ctx = (): AudioContext | undefined => {
    if (!on) return undefined;
    try {
      context ??= new AudioContext();
      if (context.state === "suspended") void context.resume();
      return context;
    } catch {
      return undefined;
    }
  };

  /** A note: a shape, from one pitch to another, rising and fading over `length` seconds. */
  const note = (type: OscillatorType, from: number, to: number, start: number, length: number, volume: number) => {
    const c = ctx();
    if (c === undefined) return;
    const t = c.currentTime + start;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + length);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain).connect(c.destination);
    osc.start(t);
    osc.stop(t + length + 0.05);
  };

  /** Filtered noise swelling and fading: a whoosh. */
  const whoosh = (length: number, low: number, high: number, volume: number) => {
    const c = ctx();
    if (c === undefined) return;
    const t = c.currentTime;
    const buffer = c.createBuffer(1, Math.floor(c.sampleRate * length), c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const source = c.createBufferSource();
    source.buffer = buffer;
    const filter = c.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(low, t);
    filter.frequency.exponentialRampToValueAtTime(high, t + length);
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + length * 0.4);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    source.connect(filter).connect(gain).connect(c.destination);
    source.start(t);
  };

  /** When the crowd last cheered (ms): a hooray now and then, not one per person. */
  let cheered = Number.NEGATIVE_INFINITY;

  return {
    on: () => on,
    toggle() {
      on = !on;
      try {
        localStorage.setItem(KEY, on ? "on" : "off");
      } catch {
        // Not remembered; it still changes now.
      }
      return on;
    },
    play(events) {
      for (const e of events) {
        if (e.type === "honk") {
          note("square", 440, 440, 0, 0.14, 0.06);
          note("square", 554, 554, 0.17, 0.18, 0.06);
        } else if (e.type === "wave") {
          note("sine", 660, 990, 0, 0.18, 0.12);
          note("sine", 880, 1320, 0.16, 0.2, 0.1);
        } else if (e.type === "chase" || (e.type === "smoke" && e.engine !== undefined)) {
          // A siren: two notes, back and forth.
          for (let i = 0; i < 4; i++) {
            note("sine", 740, 740, i * 0.5, 0.24, 0.07);
            note("sine", 980, 980, i * 0.5 + 0.25, 0.24, 0.07);
          }
        } else if (e.type === "cheer" && performance.now() - cheered > 6000) {
          // A hooray: a rising murmur and three bright notes going up.
          cheered = performance.now();
          whoosh(0.7, 500, 1600, 0.05);
          note("triangle", 523, 523, 0.05, 0.16, 0.05);
          note("triangle", 659, 659, 0.18, 0.16, 0.05);
          note("triangle", 784, 1046, 0.31, 0.3, 0.06);
        } else if (e.type === "took-off") whoosh(1.4, 300, 1200, 0.12);
        else if (e.type === "landed") whoosh(0.9, 900, 250, 0.08);
        else if (e.type === "knock") {
          // Bricks coming apart: a short rattle of clicks, and an "oof" for a person.
          whoosh(0.25, 2500, 4000, 0.06);
          for (let i = 0; i < 5; i++) note("triangle", 1800 - i * 180, 900, i * 0.04, 0.05, 0.05);
          if (e.what === "person") note("sine", 330, 180, 0.02, 0.22, 0.09);
        } else if (e.type === "bump") note("sine", 120, 60, 0, 0.18, Math.min(0.25, 0.04 + e.speed * 0.02));
      }
    },
    click() {
      note("triangle", 1200, 500, 0, 0.06, 0.08);
    },
  };
}
