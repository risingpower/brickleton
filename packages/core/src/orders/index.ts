// Parts orders: missing pieces merged by part plus colour, exported to Pick a Brick and BrickLink.

export {
  bricklinkWantedList,
  escapeXml,
  type WantedItem,
  type WantedListExport,
} from "./bricklink.ts";
export { assignLooseFind, type LooseAssignment, type LooseFind } from "./loose-bin.ts";
export { mergeMissing, normalisePart, pieceKey, piecesBySet } from "./merge.ts";
export {
  csvField,
  PAB_MAX_ELEMENTS,
  PAB_MAX_QUANTITY,
  type PabExport,
  type PabFile,
  type PabItem,
  pickABrickFiles,
} from "./pick-a-brick.ts";
export type { MergedOrder, MissingLine, OrderLine, SetMissing, SetShare } from "./types.ts";
