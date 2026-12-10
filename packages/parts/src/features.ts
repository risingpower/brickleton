// Feature tags from the primitive chain. Pure TS.
//
// Rules (decided from the titles and contents of the primitives in the LDraw library's p/, p/8/ and p/48/):
//
// 1. Only primitives (files resolved under p/) are classified. Parts and subparts (parts/, parts/s/) never are.
// 2. `logo` anywhere in the chain wins: the stud-logo primitives `logo.dat`, `logo2.dat` ... `logo5.dat` (stud.dat
//    itself references logo.dat). Printed brand logos (`logo-ferrari-*.dat` etc.) are surface decoration and stay
//    `body`.
// 3. Otherwise the OUTERMOST stud-family primitive in the chain decides. Outermost, because some stud primitives
//    are built from others of a different kind (8\stud14 "Stud Quatro", a top stud, references 8\stud8, a Duplo
//    tube); the group files (stug-*) decide for the studs they contain.
// 4. Legacy names `stu2*` ("~Moved to 8\stud*") are read as `stud*`.
// 5. `stud-under` is the underside connection: every "Stud Tube" (open, solid, split, slotted, sloped, filleted,
//    square, Quatro), Duplo tubes and hollow underside studs, the underside cross, their groups, and the partial
//    tube primitives such as 2-4stud4.dat. See STUD_UNDER below for the exact list.
// 6. `stud` is any other stud-family primitive: stud*.dat (solid, open, logo, truncated, Scala, Duplo top, electric,
//    dot pattern, holed) and the stug*.dat groups that are not tube groups.
// 7. Everything else is `body`.
import type { Feature } from "./types.ts";

export const STUD_UNDER: readonly RegExp[] = [
  /^stud3a?$/, // Stud Tube Solid
  /^stud4(a|h|o|od|oda|s|s2|f\d[nsw])?$/, // Stud Tube Open and its variants
  /^stud(8|8a|8s2)$/, // Stud Duplo Tube
  /^stud11$/, // Duplo Hollow Underside Stud Wide
  /^stud12(a|s)?$/, // Stud Underside Cross
  /^stud(16|16a|16od|18a|21a|22a|23|23d|25)$/, // Stud Tube Open: split, snap, slot, square, Quatro
  /^stud(27|27a|28|28a)$/, // Duplo Hollow Middle Stud, Duplo Tube and Stud Top
  /^stud2s(2e?)?$/, // Stud Tube Open Sliced and its extension: anti-stud recesses in inverted parts
  /^stug(3|4|4a|8)-/, // Stud Tube Solid / Tube Open / Duplo Tube groups (note: plain stug4.dat is a moved stud group)
  /^\d+-\d+stud4/, // partial stud tubes, e.g. 2-4stud4
];

const STUD_FAMILY = /^(stud|stug)/;
const STUD_LOGO = /^logo\d*$/;

/** Reads legacy "stu2*" names as their "stud*" replacements. */
function canonical(base: string): string {
  return base.startsWith("stu2") ? `stud${base.slice(4)}` : base;
}

/** Classifies one primitive on its own, or undefined if it is not a feature primitive. */
export function classifyPrimitive(base: string): Feature | undefined {
  const name = canonical(base.toLowerCase());
  if (STUD_LOGO.test(name)) return "logo";
  if (STUD_UNDER.some((rule) => rule.test(name))) return "stud-under";
  if (STUD_FAMILY.test(name)) return "stud";
  return undefined;
}

/** The feature for a file entered from a parent with feature `outer`. */
export function nextFeature(outer: Feature, base: string, primitive: boolean): Feature {
  if (outer === "logo" || !primitive) return outer;
  const own = classifyPrimitive(base);
  if (own === "logo") return "logo";
  if (outer !== "body") return outer;
  return own ?? "body";
}
