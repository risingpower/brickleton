import { describe, expect, it } from "vitest";
import {
  assignLooseFind,
  bricklinkWantedList,
  escapeXml,
  mergeMissing,
  PAB_MAX_ELEMENTS,
  pickABrickFiles,
  piecesBySet,
  type SetMissing,
} from "../src/orders/index.ts";

const sets: SetMissing[] = [
  {
    setId: "a",
    lines: [
      { part: "3001", colour: 4, quantity: 2, elementId: "300121", bricklinkItem: "3001", bricklinkColour: 5 },
      { part: "3023", colour: 15, quantity: 1 },
    ],
  },
  {
    setId: "b",
    lines: [
      // Same part and colour under a reissued element ID: still one order line.
      { part: " 3001 ", colour: 4, quantity: 3, elementId: "4211058" },
      { part: "3001", colour: 1, quantity: 1, elementId: "300123", bricklinkItem: "3001", bricklinkColour: 7 },
    ],
  },
];

describe("mergeMissing", () => {
  it("merges by part plus colour, not element ID, and keeps the per-set breakdown", () => {
    const order = mergeMissing(sets);
    expect(order.setIds).toEqual(["a", "b"]);
    expect(order.lines).toEqual([
      {
        part: "3001",
        colour: 1,
        quantity: 1,
        elementIds: ["300123"],
        bricklinkItem: "3001",
        bricklinkColour: 7,
        bySet: [{ setId: "b", quantity: 1 }],
      },
      {
        part: "3001",
        colour: 4,
        quantity: 5,
        elementIds: ["300121", "4211058"],
        bricklinkItem: "3001",
        bricklinkColour: 5,
        bySet: [
          { setId: "a", quantity: 2 },
          { setId: "b", quantity: 3 },
        ],
      },
      { part: "3023", colour: 15, quantity: 1, elementIds: [], bySet: [{ setId: "a", quantity: 1 }] },
    ]);
    expect(piecesBySet(order)).toEqual([
      { setId: "a", quantity: 3 },
      { setId: "b", quantity: 4 },
    ]);
  });

  it("rejects a non-positive or fractional quantity", () => {
    expect(() => mergeMissing([{ setId: "a", lines: [{ part: "1", colour: 0, quantity: 0 }] }])).toThrow(RangeError);
    expect(() => mergeMissing([{ setId: "a", lines: [{ part: "1", colour: 0, quantity: 1.5 }] }])).toThrow(RangeError);
  });
});

describe("pickABrickFiles", () => {
  it("uses the first element ID and reports lines without one", () => {
    const out = pickABrickFiles(mergeMissing(sets));
    expect(out.files).toHaveLength(1);
    expect(out.files[0]?.items).toEqual([
      { elementId: "300121", quantity: 5 },
      { elementId: "300123", quantity: 1 },
    ]);
    expect(out.files[0]?.csv).toBe("elementId,quantity\r\n300121,5\r\n300123,1\r\n");
    expect(JSON.parse(out.files[0]?.json ?? "")).toEqual(out.files[0]?.items);
    expect(out.missingElementId.map((l) => [l.part, l.colour])).toEqual([["3023", 15]]);
  });

  it("spreads more than 999 of an element and more than 400 elements across files", () => {
    const lines = Array.from({ length: 401 }, (_, i) => ({
      part: `p${i}`,
      colour: 0,
      quantity: 1,
      elementId: `${1000 + i}`,
    }));
    lines[0] = { ...lines[0], part: "p0", colour: 0, quantity: 2000, elementId: "1000" };
    const out = pickABrickFiles(mergeMissing([{ setId: "a", lines }]));
    expect(out.files.map((f) => f.items.length)).toEqual([PAB_MAX_ELEMENTS, 1, 1, 1]);
    expect(out.files.flatMap((f) => f.items.filter((i) => i.elementId === "1000").map((i) => i.quantity))).toEqual([
      999, 999, 2,
    ]);
  });
});

describe("bricklinkWantedList", () => {
  it("writes the wanted list and reports lines without BrickLink IDs", () => {
    const out = bricklinkWantedList(mergeMissing(sets));
    expect(out.xml).toBe(
      "<INVENTORY>\n" +
        "<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>3001</ITEMID><COLOR>5</COLOR><MINQTY>5</MINQTY></ITEM>\n" +
        "<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>3001</ITEMID><COLOR>7</COLOR><MINQTY>1</MINQTY></ITEM>\n" +
        "</INVENTORY>\n",
    );
    expect(out.missingBricklinkId.map((l) => l.part)).toEqual(["3023"]);
  });

  it("escapes markup and drops characters XML cannot hold", () => {
    expect(escapeXml(`a<b>&"c'\u0001d`)).toBe("a&lt;b&gt;&amp;&quot;c&apos;d");
  });
});

describe("assignLooseFind", () => {
  const bin: SetMissing[] = [
    {
      setId: "big",
      lines: [
        { part: "3001", colour: 4, quantity: 1 },
        { part: "3003", colour: 0, quantity: 5 },
      ],
    },
    {
      setId: "small",
      lines: [
        { part: "3001", colour: 4, quantity: 1 },
        { part: "3003", colour: 0, quantity: 1 },
      ],
    },
    {
      setId: "tied",
      lines: [
        { part: "3001", colour: 4, quantity: 1 },
        { part: "3004", colour: 0, quantity: 1 },
      ],
    },
  ];

  it("gives the piece to the set that becomes complete soonest, ties to the earlier set", () => {
    // small and tied both have 1 left after; small comes first.
    const out = assignLooseFind(bin, { part: "3001", colour: 4 });
    expect(out.assigned).toEqual([{ setId: "small", quantity: 1 }]);
    expect(out.sets[1]?.lines).toEqual([{ part: "3003", colour: 0, quantity: 1 }]);
  });

  it("follows input order on a tie, so reordering the sets changes the winner", () => {
    const [big, small, tied] = bin;
    if (!big || !small || !tied) throw new Error("fixture");
    expect(assignLooseFind([big, tied, small], { part: "3001", colour: 4 }).assigned).toEqual([
      { setId: "tied", quantity: 1 },
    ]);
  });

  it("assigns several pieces one at a time and reports what no set needs", () => {
    const out = assignLooseFind(bin, { part: "3001", colour: 4, quantity: 5 });
    expect(out.assigned).toEqual([
      { setId: "small", quantity: 1 },
      { setId: "tied", quantity: 1 },
      { setId: "big", quantity: 1 },
    ]);
    expect(out.unassigned).toBe(2);
  });

  it("picks the set completed soonest even when it needs fewer of the piece", () => {
    const sets2: SetMissing[] = [
      { setId: "x", lines: [{ part: "3001", colour: 4, quantity: 3 }] },
      {
        setId: "y",
        lines: [
          { part: "3001", colour: 4, quantity: 1 },
          { part: "9", colour: 0, quantity: 1 },
        ],
      },
    ];
    // x: 3 → 2 after; y: 2 → 1 after.
    expect(assignLooseFind(sets2, { part: "3001", colour: 4 }).assigned).toEqual([{ setId: "y", quantity: 1 }]);
  });
});
