import { describe, expect, it } from "vitest";
import {
  catalogueFromCsv,
  elementsFromCsv,
  lookUpElement,
  parseCsv,
  parseElementRows,
  setInventoryFromCsv,
} from "../src/index.ts";

describe("parseCsv", () => {
  it("handles quotes, doubled quotes, commas and line breaks inside quotes, and CRLF", () => {
    expect(parseCsv('a,b\r\n"x, ""y""","line\nbreak"\r\n')).toEqual([
      ["a", "b"],
      ['x, "y"', "line\nbreak"],
    ]);
  });
});

describe("catalogueFromCsv", () => {
  // Made-up rows in Rebrickable's column layout.
  const themes = "id,name,parent_id\n52,City,\n61,Police,52\n";
  const sets =
    'set_num,name,year,theme_id,num_parts,img_url\n90001-1,"Harbour, Small",2012,61,250,https://x/90001-1.jpg\n90002-1,Shed,2013,52,40,\n';

  it("maps set numbers to name, year, top-level theme, part count and picture", () => {
    expect(catalogueFromCsv(sets, themes)).toEqual({
      "90001-1": { name: "Harbour, Small", year: 2012, theme: "City", parts: 250, image: "https://x/90001-1.jpg" },
      "90002-1": { name: "Shed", year: 2013, theme: "City", parts: 40 },
    });
  });

  it("says which column is missing", () => {
    expect(() => catalogueFromCsv("set_num,name\n1-1,x\n", themes)).toThrow(/no "year" column/);
  });
});

describe("elementsFromCsv", () => {
  // Made-up rows in Rebrickable's column layout.
  const csv = {
    elements: "element_id,part_num,color_id,design_id\n900001,3001,4,\n900002,3023,999,\n900003,rb77,4,\n",
    parts: "part_num,name,part_cat_id,part_material\n3001,Brick 2 x 4,11,Plastic\nrb77,Odd Part,11,Plastic\n",
    partMappings:
      "part_num,ext_system,ext_id,is_export_id,is_import_id\n3001,BL,3001,True,True\nrb77,LD,77B,True,True\nrb77,LD,77a,False,True\n",
    colorMappings:
      "id,ext_system,ext_id,ext_descr,is_export_id,is_import_id\n4,LD,4,x,True,True\n4,BL,5,x,True,True\n4,LD,999,x,False,True\n",
  };

  it("maps element IDs to LDraw part and colour and BrickLink item and colour, using export IDs", () => {
    const file = elementsFromCsv(csv);
    expect(lookUpElement(file, "900001")).toEqual({
      part: "3001",
      colour: 4,
      bricklinkItem: "3001",
      bricklinkColour: 5,
      name: "Brick 2 x 4",
    });
    // No LDraw mapping for the part: Rebrickable's number stands; the LDraw export ID wins over an import-only one.
    expect(lookUpElement(file, "900003")).toMatchObject({ part: "77b", bricklinkItem: "rb77", name: "Odd Part" });
  });

  it("leaves out an element whose colour has no LDraw code, and knows no others", () => {
    const file = elementsFromCsv(csv);
    expect(lookUpElement(file, "900002")).toBeUndefined();
    expect(lookUpElement(file, "123")).toBeUndefined();
    expect(lookUpElement(file, "__proto__")).toBeUndefined();
  });
});

describe("parseElementRows", () => {
  it("reads spreadsheet rows: element first, the last whole number after it as the quantity", () => {
    const pasted =
      "Element ID\tDescription\tQty missing\n4210934\tMinifig cap, 2 colours\t1\n4170457\tWheel rim 11x12\t4\n\n3005748\n";
    expect(parseElementRows(pasted)).toEqual({
      rows: [
        { element: "4210934", quantity: 1 },
        { element: "4170457", quantity: 4 },
        { element: "3005748", quantity: 1 },
      ],
      skipped: [],
    });
  });

  it("reads CSV rows, and returns rows it cannot read rather than guessing", () => {
    expect(parseElementRows('4210934,"Cap, grey",2\nTile 1x4\n4211053,x,0')).toEqual({
      rows: [{ element: "4210934", quantity: 2 }],
      skipped: ["Tile 1x4", "4211053,x,0"],
    });
  });
});

describe("setInventoryFromCsv", () => {
  // Made-up rows in Rebrickable's column layout.
  const csv = {
    inventories: "id,version,set_num\n10,1,90001-1\n11,2,90001-1\n12,1,90002-1\n",
    inventoryParts:
      "inventory_id,part_num,color_id,quantity,is_spare,img_url\n" +
      "10,3001,4,9,False,x\n" + // the old version
      "11,3001,4,2,False,x\n" +
      "11,3001,4,1,True,x\n" + // a spare
      "11,3001,4,3,False,x\n" + // listed twice: merged
      "11,60592c01,15,1,False,x\n" +
      "11,3004,999,1,False,x\n" + // no LDraw colour
      "12,3005,1,5,False,x\n",
    parts:
      "part_num,name,part_cat_id,part_material\n3001,Brick 2 x 4,11,Plastic\n60592c01,Window 1 x 2 x 2 with Glass,16,Plastic\n3004,Brick 1 x 2,11,Plastic\n",
    categories: "id,name\n11,Bricks\n16,Windows and Doors\n",
    partMappings: "part_num,ext_system,ext_id,is_export_id,is_import_id\n60592c01,LD,60592c01,True,True\n",
    colorMappings:
      "id,ext_system,ext_id,ext_descr,is_export_id,is_import_id\n4,LD,4,[],True,True\n15,LD,15,[],True,True\n999,BL,1,[],True,True\n",
  };

  it("reads the newest inventory, merges repeats, leaves out spares and colours LDraw lacks", () => {
    const got = setInventoryFromCsv(csv, "90001-1");
    expect(got.inventory).toBe("11");
    expect(got.skipped).toBe(1);
    expect(got.items).toEqual([
      { part: "3001", colour: 4, quantity: 5, name: "Brick 2 x 4", category: "Bricks" },
      { part: "60592c01", colour: 15, quantity: 1, name: "Window 1 x 2 x 2 with Glass", category: "Windows and Doors" },
    ]);
  });

  it("has nothing for a set Rebrickable does not list", () => {
    expect(setInventoryFromCsv(csv, "1-1")).toEqual({ items: [], skipped: 0 });
  });
});
