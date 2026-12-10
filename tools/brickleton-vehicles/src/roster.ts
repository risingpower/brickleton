import { join, resolve } from "node:path";
import type { MocTag } from "@brickleton/import-ldraw";

export interface BrickletonVehicleSpec {
  readonly id: string;
  readonly name: string;
  readonly tag: Exclude<MocTag, "building">;
  readonly file: string;
  readonly description: string;
  readonly author: string;
  readonly license: string;
  /** Expected number of rolling wheel movers (for cars). */
  readonly expectedWheels?: number;
  /** Expected number of spinning rotor/propeller movers (for aircraft). */
  readonly expectedRotors?: number;
  /** Whether the blueprint includes steering wheel 3829c01 for driver-seat camera V. */
  readonly hasSteeringWheel: boolean;
}

export const BLUEPRINTS_DIR = resolve(import.meta.dirname, "../blueprints");

export const BRICKLETON_VEHICLES: readonly BrickletonVehicleSpec[] = [
  // Cars (5)
  {
    id: "brickleton-convertible",
    name: "Brickleton Pastel Convertible",
    tag: "vehicle",
    file: "brickleton-convertible.ldr",
    description: "Pastel pink & coral open-top Miami sports convertible",
    author: "Brickleton",
    license: "CC0-1.0",
    expectedWheels: 4,
    hasSteeringWheel: true,
  },
  {
    id: "brickleton-supercar",
    name: "Brickleton 80s Wedge Supercar",
    tag: "vehicle",
    file: "brickleton-supercar.ldr",
    description: "Sleek white & teal retro 80s wedge supercar",
    author: "Brickleton",
    license: "CC0-1.0",
    expectedWheels: 4,
    hasSteeringWheel: true,
  },
  {
    id: "brickleton-cab",
    name: "Brickleton Checker Cab",
    tag: "vehicle",
    file: "brickleton-cab.ldr",
    description: "Bright yellow Miami checker cab with roof sign",
    author: "Brickleton",
    license: "CC0-1.0",
    expectedWheels: 4,
    hasSteeringWheel: true,
  },
  {
    id: "brickleton-police",
    name: "Brickleton Coastal Police Cruiser",
    tag: "vehicle",
    file: "brickleton-police.ldr",
    description: "White & teal-stripe Miami coastal police cruiser with trans-red/blue lightbar",
    author: "Brickleton",
    license: "CC0-1.0",
    expectedWheels: 4,
    hasSteeringWheel: true,
  },
  {
    id: "brickleton-fire",
    name: "Brickleton Coastal Fire Engine",
    tag: "vehicle",
    file: "brickleton-fire.ldr",
    description: "Red coastal fire engine with 6 heavy wheels and roof ladder",
    author: "Brickleton",
    license: "CC0-1.0",
    expectedWheels: 6,
    hasSteeringWheel: true,
  },

  // Boats (3)
  {
    id: "brickleton-speedboat",
    name: "Brickleton Offshore Speedboat",
    tag: "boat",
    file: "brickleton-speedboat.ldr",
    description: "Sleek pastel coral & white offshore racing speedboat",
    author: "Brickleton",
    license: "CC0-1.0",
    hasSteeringWheel: true,
  },
  {
    id: "brickleton-yacht",
    name: "Brickleton Star Island Yacht",
    tag: "boat",
    file: "brickleton-yacht.ldr",
    description: "White & navy luxury cabin cruiser for Star Island / marina",
    author: "Brickleton",
    license: "CC0-1.0",
    hasSteeringWheel: true,
  },
  {
    id: "brickleton-patrol-boat",
    name: "Brickleton Harbour Patrol Boat",
    tag: "boat",
    file: "brickleton-patrol-boat.ldr",
    description: "Coast-guard / harbour patrol boat in white, orange & teal",
    author: "Brickleton",
    license: "CC0-1.0",
    hasSteeringWheel: true,
  },

  // Aircraft (2)
  {
    id: "brickleton-chopper",
    name: "Brickleton Coastal Chopper",
    tag: "aircraft",
    file: "brickleton-chopper.ldr",
    description: "Coastal rescue / luxury helicopter for the Star Island helipad",
    author: "Brickleton",
    license: "CC0-1.0",
    expectedRotors: 1,
    hasSteeringWheel: true,
  },
  {
    id: "brickleton-seaplane",
    name: "Brickleton Tropical Seaplane",
    tag: "aircraft",
    file: "brickleton-seaplane.ldr",
    description: "Tropical pontoon seaplane in white, medium azure & coral",
    author: "Brickleton",
    license: "CC0-1.0",
    expectedRotors: 1,
    hasSteeringWheel: true,
  },
];

export function blueprintPath(spec: BrickletonVehicleSpec): string {
  return join(BLUEPRINTS_DIR, spec.file);
}
