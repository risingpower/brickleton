// A first guess at what a build is, from its parts' LDraw descriptions. Only a default: the player
// says what a build is, and the parts never decide it on their own.

import type { BuildType } from "./town.ts";

const has = (names: readonly string[], pattern: RegExp): number => names.filter((n) => pattern.test(n)).length;

/** Builds of this many parts or fewer, with nothing that says otherwise, are small items. */
export const PROP_PARTS = 12;

/** Studs of ground off a build's base (a pier, a jetty) that make it a waterfront building. */
export const PIER_STUDS = 10;

/** `shape` is the build's ground shape (see TownBuild.shape), when known. */
export function guessBuildType(partNames: readonly string[], shape?: string): BuildType {
  if (has(partNames, /\b(boat|hull)\b/i) > 0) return "boat";
  if (has(partNames, /\b(propeller|rotor)\b/i) > 0) return "aircraft";
  // Wheels and tyres, but not steering wheels, wheel holders or the plates that carry wheel pins.
  const wheels = has(partNames, /^(tyre|tire|wheel)\b/i);
  if (wheels >= 3) return "vehicle";
  // Steered but not on wheels, or carrying a life jacket: a boat built from bricks.
  if (has(partNames, /\b(steering|life jacket|lifebelt|life preserver)\b/i) > 0) return "boat";
  if (partNames.length <= PROP_PARTS) return "prop";
  // A building with a strip of ground off its base: a house with a pier.
  if (shape !== undefined && [...shape].filter((c) => c === "~").length >= PIER_STUDS) return "waterfront";
  return "building";
}
