// Merging and exporting never lose or invent pieces, never break the Pick a Brick limits,
// and the CSV and XML read back to exactly what went in.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  assignLooseFind,
  bricklinkWantedList,
  mergeMissing,
  PAB_MAX_ELEMENTS,
  PAB_MAX_QUANTITY,
  pickABrickFiles,
  pieceKey,
  type SetMissing,
} from "../src/orders/index.ts";

const RUNS = 100;
const weird = fc.string({ minLength: 1, maxLength: 8 }).filter((s) => s.trim() !== "");
const line = fc.record(
  {
    part: fc.oneof(fc.constantFrom("3001", "3003", "3023", "3069b"), weird),
    colour: fc.constantFrom(0, 1, 4, 15),
    quantity: fc.oneof(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 3000 })),
    elementId: fc.oneof(fc.constantFrom("300121", "4211058", "6000"), weird),
    bricklinkColour: fc.integer({ min: 1, max: 200 }),
    bricklinkItem: fc.oneof(fc.constantFrom("3001", "3003"), weird),
  },
  { requiredKeys: ["part", "colour", "quantity"] },
);
const setsArb: fc.Arbitrary<SetMissing[]> = fc.uniqueArray(
  fc.record({ setId: fc.constantFrom("a", "b", "c", "d", "e"), lines: fc.array(line, { maxLength: 12 }) }),
  { selector: (s) => s.setId, maxLength: 5 },
);

function totalsByKey(sets: readonly SetMissing[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of sets)
    for (const l of s.lines) m.set(pieceKey(l.part, l.colour), (m.get(pieceKey(l.part, l.colour)) ?? 0) + l.quantity);
  return m;
}

/** A strict RFC 4180 reader for the test. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let i = 0;
  let quoted = false;
  while (i < text.length) {
    const ch = text[i] ?? "";
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 2;
      } else if (ch === '"') {
        quoted = false;
        i += 1;
      } else {
        field += ch;
        i += 1;
      }
    } else if (ch === '"') {
      quoted = true;
      i += 1;
    } else if (ch === ",") {
      row.push(field);
      field = "";
      i += 1;
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += 2;
    } else {
      field += ch;
      i += 1;
    }
  }
  return rows;
}

function unescapeXml(s: string): string {
  expect(s).not.toMatch(/[<>"']/);
  expect(s).not.toMatch(/&(?!(amp|lt|gt|quot|apos);)/);
  return s.replace(
    /&(amp|lt|gt|quot|apos);/g,
    (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[e] ?? "",
  );
}

function parseWantedList(xml: string): { itemId: string; colour: number; quantity: number }[] {
  expect(xml).toMatch(/^<INVENTORY>\n[\s\S]*<\/INVENTORY>\n$/);
  const items = [
    ...xml.matchAll(
      /<ITEM><ITEMTYPE>P<\/ITEMTYPE><ITEMID>([^<]*)<\/ITEMID><COLOR>(\d+)<\/COLOR><MINQTY>(\d+)<\/MINQTY><\/ITEM>/g,
    ),
  ];
  const stripped = xml.replace(/<ITEM>.*?<\/ITEM>/g, "").replace(/\s|<\/?INVENTORY>/g, "");
  expect(stripped).toBe("");
  return items.map((m) => ({ itemId: unescapeXml(m[1] ?? ""), colour: Number(m[2]), quantity: Number(m[3]) }));
}

/** XML 1.0 drops these; the generator's strings may hold them. */
function xmlSafe(s: string): string {
  return [...s]
    .filter((c) => {
      const cp = c.codePointAt(0) ?? 0;
      return (
        cp === 9 ||
        cp === 10 ||
        cp === 13 ||
        (cp >= 0x20 && cp <= 0xd7ff) ||
        (cp >= 0xe000 && cp <= 0xfffd) ||
        cp >= 0x10000
      );
    })
    .join("");
}

describe("order properties", () => {
  it("merging keeps every part-and-colour total and every set's share", () => {
    fc.assert(
      fc.property(setsArb, (sets) => {
        const order = mergeMissing(sets);
        const expected = totalsByKey(sets);
        expect(new Map(order.lines.map((l) => [pieceKey(l.part, l.colour), l.quantity]))).toEqual(expected);
        expect(order.lines).toHaveLength(expected.size);
        for (const l of order.lines) expect(l.bySet.reduce((n, s) => n + s.quantity, 0)).toBe(l.quantity);
        for (const s of sets) {
          const own = totalsByKey([s]);
          for (const [key, q] of own) {
            const merged = order.lines.find((l) => pieceKey(l.part, l.colour) === key);
            expect(merged?.bySet.find((b) => b.setId === s.setId)?.quantity).toBe(q);
          }
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("Pick a Brick files keep the limits and the totals, and the CSV and JSON read back exactly", () => {
    fc.assert(
      fc.property(setsArb, (sets) => {
        const order = mergeMissing(sets);
        const out = pickABrickFiles(order);
        const want = new Map<string, number>();
        for (const l of order.lines) {
          const e = l.elementIds[0];
          if (e !== undefined) want.set(e, (want.get(e) ?? 0) + l.quantity);
        }
        const got = new Map<string, number>();
        for (const f of out.files) {
          expect(f.items.length).toBeGreaterThan(0);
          expect(f.items.length).toBeLessThanOrEqual(PAB_MAX_ELEMENTS);
          expect(new Set(f.items.map((i) => i.elementId)).size).toBe(f.items.length);
          for (const i of f.items) {
            expect(i.quantity).toBeGreaterThan(0);
            expect(i.quantity).toBeLessThanOrEqual(PAB_MAX_QUANTITY);
            got.set(i.elementId, (got.get(i.elementId) ?? 0) + i.quantity);
          }
          const rows = parseCsv(f.csv);
          expect(rows[0]).toEqual(["elementId", "quantity"]);
          expect(rows.slice(1)).toEqual(f.items.map((i) => [i.elementId, String(i.quantity)]));
          expect(JSON.parse(f.json)).toEqual(f.items);
        }
        expect(got).toEqual(want);
        // Every line is in a file or reported.
        expect(out.missingElementId).toEqual(order.lines.filter((l) => l.elementIds.length === 0));
      }),
      { numRuns: RUNS },
    );
  });

  it("the BrickLink XML reads back to the items, with every line listed or reported", () => {
    fc.assert(
      fc.property(setsArb, (sets) => {
        const order = mergeMissing(sets);
        const out = bricklinkWantedList(order);
        expect(parseWantedList(out.xml)).toEqual(out.items.map((i) => ({ ...i, itemId: xmlSafe(i.itemId) })));
        const listed = out.items.reduce((n, i) => n + i.quantity, 0);
        const reported = out.missingBricklinkId.reduce((n, l) => n + l.quantity, 0);
        expect(listed + reported).toBe(order.lines.reduce((n, l) => n + l.quantity, 0));
      }),
      { numRuns: RUNS },
    );
  });

  it("loose finds go to a needing set that ends with the fewest missing, and pieces are conserved", () => {
    fc.assert(
      fc.property(
        setsArb,
        fc.constantFrom("3001", "3003"),
        fc.constantFrom(0, 4),
        fc.integer({ min: 1, max: 30 }),
        (sets, part, colour, quantity) => {
          const out = assignLooseFind(sets, { part, colour, quantity });
          const key = pieceKey(part, colour);
          const need = totalsByKey(sets).get(key) ?? 0;
          const given = out.assigned.reduce((n, a) => n + a.quantity, 0);
          expect(given + out.unassigned).toBe(quantity);
          expect(given).toBe(Math.min(need, quantity));
          expect(totalsByKey(out.sets).get(key) ?? 0).toBe(need - given);
          // A single piece: no other needing set would be left with fewer missing.
          const one = assignLooseFind(sets, { part, colour });
          const winner = one.assigned[0];
          if (winner === undefined) return;
          const count = (s: SetMissing) => s.lines.reduce((n, l) => n + l.quantity, 0);
          const winnerAfter = count(one.sets.find((s) => s.setId === winner.setId) ?? { setId: "", lines: [] });
          sets.forEach((s, i) => {
            if (!s.lines.some((l) => pieceKey(l.part, l.colour) === key)) return;
            const after = count(s) - 1;
            const winnerIndex = sets.findIndex((x) => x.setId === winner.setId);
            expect(after > winnerAfter || (after === winnerAfter && i >= winnerIndex)).toBe(true);
          });
        },
      ),
      { numRuns: RUNS },
    );
  });
});
