/** One kind of piece a set is missing. */
export interface MissingLine {
  /** LDraw part ID or LEGO design ID, e.g. "3001". Matched trimmed and case-insensitively. */
  readonly part: string;
  /** Colour (LDraw colour code). */
  readonly colour: number;
  /** Positive whole number of pieces. */
  readonly quantity: number;
  /** LEGO element ID (part plus colour plus issue), for Pick a Brick. */
  readonly elementId?: string;
  /** BrickLink colour ID, for a wanted list. */
  readonly bricklinkColour?: number;
  /** BrickLink item number, for a wanted list. */
  readonly bricklinkItem?: string;
}

export interface SetMissing {
  readonly setId: string;
  readonly lines: readonly MissingLine[];
}

/** The pieces one set needs of a merged order line. */
export interface SetShare {
  readonly setId: string;
  readonly quantity: number;
}

/** One part-and-colour across every set. */
export interface OrderLine {
  /** Normalised part: trimmed, lower case. */
  readonly part: string;
  readonly colour: number;
  readonly quantity: number;
  /** Every element ID seen for this part and colour, first seen first. Exports use the first. */
  readonly elementIds: readonly string[];
  /** The first BrickLink colour and item ID seen, if any. */
  readonly bricklinkColour?: number;
  readonly bricklinkItem?: string;
  /** Per set, in input set order. */
  readonly bySet: readonly SetShare[];
}

export interface MergedOrder {
  /** Every input set ID, in input order. */
  readonly setIds: readonly string[];
  /** Sorted by part, then colour. */
  readonly lines: readonly OrderLine[];
}
