// Rebrickable's bulk CSV downloads (rebrickable.com/downloads) into a small local catalogue: set
// number -> name, year, theme. Read from files the user downloads; check Rebrickable's terms for
// the CSVs before shipping this beyond your own machine.

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

/** Rows as objects keyed by the header row. Throws if a required column is missing. */
export function csvRecords(text: string, required: readonly string[]): Record<string, string>[] {
  const [header, ...rows] = parseCsv(text);
  if (header === undefined) return [];
  for (const column of required) {
    if (!header.includes(column)) throw new Error(`CSV has no "${column}" column (it has ${header.join(", ")})`);
  }
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

export interface CatalogueSet {
  readonly name: string;
  readonly year: number;
  /** The top-level theme, e.g. "City" rather than "Police". */
  readonly theme: string;
  readonly parts: number;
  /** Rebrickable's picture of the set, when it has one. Shown with credit, fetched to the user's machine, never bundled. */
  readonly image?: string;
}

export type Catalogue = Readonly<Record<string, CatalogueSet>>;

export function catalogueFromCsv(setsCsv: string, themesCsv: string): Catalogue {
  const themes = new Map(csvRecords(themesCsv, ["id", "name", "parent_id"]).map((t) => [t["id"] ?? "", t] as const));
  const topTheme = (id: string): string => {
    let theme = themes.get(id);
    for (let hops = 0; theme?.["parent_id"] && hops < 10; hops++) {
      const parent = themes.get(theme["parent_id"] ?? "");
      if (parent === undefined) break;
      theme = parent;
    }
    return theme?.["name"] ?? "";
  };
  const out: Record<string, CatalogueSet> = {};
  for (const s of csvRecords(setsCsv, ["set_num", "name", "year", "theme_id", "num_parts"])) {
    const number = s["set_num"] ?? "";
    if (number === "") continue;
    const image = s["img_url"] ?? "";
    out[number] = {
      name: s["name"] ?? "",
      year: Number(s["year"] ?? 0),
      theme: topTheme(s["theme_id"] ?? ""),
      parts: Number(s["num_parts"] ?? 0),
      ...(image.startsWith("https://") ? { image } : {}),
    };
  }
  return out;
}

/** What a LEGO element ID (one part in one colour) is, in LDraw and BrickLink terms. */
export interface ElementInfo {
  /** LDraw part ID. */
  readonly part: string;
  /** LDraw colour code. */
  readonly colour: number;
  readonly bricklinkItem: string;
  readonly bricklinkColour?: number;
  readonly name: string;
}

/**
 * The elements file, compact: element ID -> [LDraw part, LDraw colour, BrickLink item, BrickLink
 * colour or -1], with part names kept once per part.
 */
export interface ElementsFile {
  readonly elements: Readonly<Record<string, readonly [string, number, string, number]>>;
  readonly names: Readonly<Record<string, string>>;
}

/** Each system's export ID per Rebrickable ID, from part_mappings.csv or color_mappings.csv. */
function exportIds(csv: string, idColumn: string): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const r of csvRecords(csv, [idColumn, "ext_system", "ext_id", "is_export_id"])) {
    if (r["is_export_id"] !== "True") continue;
    const id = r[idColumn] ?? "";
    const systems = out.get(id) ?? new Map<string, string>();
    systems.set(r["ext_system"] ?? "", r["ext_id"] ?? "");
    out.set(id, systems);
  }
  return out;
}

/**
 * Element IDs to LDraw and BrickLink, from Rebrickable's elements, parts and mappings CSVs. An
 * element whose colour has no LDraw code is left out, as the game could not draw it.
 */
export function elementsFromCsv(csv: {
  readonly elements: string;
  readonly parts: string;
  readonly partMappings: string;
  readonly colorMappings: string;
}): ElementsFile {
  const partIds = exportIds(csv.partMappings, "part_num");
  const colourIds = exportIds(csv.colorMappings, "id");
  const partNames = new Map(
    csvRecords(csv.parts, ["part_num", "name"]).map((p) => [p["part_num"] ?? "", p["name"] ?? ""]),
  );
  const elements: Record<string, readonly [string, number, string, number]> = {};
  const names: Record<string, string> = {};
  for (const e of csvRecords(csv.elements, ["element_id", "part_num", "color_id"])) {
    const id = e["element_id"] ?? "";
    const rb = e["part_num"] ?? "";
    const ldColour = colourIds.get(e["color_id"] ?? "")?.get("LD");
    if (!/^\d+$/.test(id) || rb === "" || ldColour === undefined || !/^\d+$/.test(ldColour)) continue;
    const part = (partIds.get(rb)?.get("LD") ?? rb).toLowerCase();
    const blColour = colourIds.get(e["color_id"] ?? "")?.get("BL");
    elements[id] = [
      part,
      Number(ldColour),
      partIds.get(rb)?.get("BL") ?? rb,
      blColour === undefined ? -1 : Number(blColour),
    ];
    names[part] ??= partNames.get(rb) ?? "";
  }
  return { elements, names };
}

/** One element from the elements file, if it is there. */
export function lookUpElement(file: ElementsFile, elementId: string): ElementInfo | undefined {
  const e = Object.hasOwn(file.elements, elementId) ? file.elements[elementId] : undefined;
  if (e === undefined) return undefined;
  const [part, colour, bricklinkItem, bricklinkColour] = e;
  return {
    part,
    colour,
    bricklinkItem,
    ...(bricklinkColour < 0 ? {} : { bricklinkColour }),
    name: Object.hasOwn(file.names, part) ? (file.names[part] ?? "") : "",
  };
}

export interface ElementRows {
  /** Element ID and quantity, one per row, in order. */
  readonly rows: readonly { readonly element: string; readonly quantity: number }[];
  /** Rows that were not understood, as given. */
  readonly skipped: readonly string[];
}

/**
 * Rows pasted from a spreadsheet (tabs) or a CSV (commas): the first cell is the element ID and
 * the last whole number after it is the quantity (1 if there is none), so "4210934 · Minifig cap ·
 * 1" and "4210934,2" both read. A header row and blank rows are passed over.
 */
export function parseElementRows(text: string): ElementRows {
  const rows: { element: string; quantity: number }[] = [];
  const skipped: string[] = [];
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (line === "") continue;
    const cells = (line.includes("\t") ? line.split("\t") : (parseCsv(line)[0] ?? [])).map((c) => c.trim());
    const element = cells[0] ?? "";
    if (!/^\d+$/.test(element)) {
      // The first line may be a header such as "Element ID, Qty".
      if (i > 0 || /\d{4,}/.test(line)) skipped.push(line);
      continue;
    }
    const quantity = cells
      .slice(1)
      .reverse()
      .find((c) => /^\d+$/.test(c));
    if (quantity !== undefined && Number(quantity) < 1) {
      skipped.push(line);
      continue;
    }
    rows.push({ element, quantity: quantity === undefined ? 1 : Number(quantity) });
  }
  return { rows, skipped };
}

/** One line of a set's parts list, in LDraw terms. */
export interface InventoryItem {
  /** LDraw part ID, lower case. */
  readonly part: string;
  /** LDraw colour code. */
  readonly colour: number;
  readonly quantity: number;
  /** Rebrickable's part name, e.g. "Brick 1 x 4". */
  readonly name: string;
  /** Rebrickable's part category, e.g. "Windows and Doors". */
  readonly category: string;
}

/**
 * A set's parts (spares left out) from Rebrickable's CSVs, using its newest inventory. Parts whose
 * colour has no LDraw code are counted in `skipped`. `inventoryParts` may be only the rows of that
 * set's inventory (with the header), as the whole file is large.
 */
export function setInventoryFromCsv(
  csv: {
    readonly inventories: string;
    readonly inventoryParts: string;
    readonly parts: string;
    readonly categories: string;
    readonly partMappings: string;
    readonly colorMappings: string;
  },
  setNumber: string,
): { readonly inventory?: string; readonly items: readonly InventoryItem[]; readonly skipped: number } {
  const inventory = newestInventory(csv.inventories, setNumber);
  if (inventory === undefined) return { items: [], skipped: 0 };
  const partIds = exportIds(csv.partMappings, "part_num");
  const colourIds = exportIds(csv.colorMappings, "id");
  const categories = new Map(csvRecords(csv.categories, ["id", "name"]).map((c) => [c["id"] ?? "", c["name"] ?? ""]));
  const parts = new Map(
    csvRecords(csv.parts, ["part_num", "name", "part_cat_id"]).map((p) => [
      p["part_num"] ?? "",
      { name: p["name"] ?? "", category: categories.get(p["part_cat_id"] ?? "") ?? "" },
    ]),
  );
  const merged = new Map<string, InventoryItem>();
  let skipped = 0;
  for (const r of csvRecords(csv.inventoryParts, ["inventory_id", "part_num", "color_id", "quantity", "is_spare"])) {
    if (r["inventory_id"] !== inventory || r["is_spare"] === "True") continue;
    const rb = r["part_num"] ?? "";
    const quantity = Number(r["quantity"] ?? 0);
    const ldColour = colourIds.get(r["color_id"] ?? "")?.get("LD");
    if (ldColour === undefined || !/^\d+$/.test(ldColour)) {
      skipped += quantity;
      continue;
    }
    const part = (partIds.get(rb)?.get("LD") ?? rb).toLowerCase();
    const key = `${part} ${ldColour}`;
    const known = merged.get(key);
    const info = parts.get(rb) ?? { name: "", category: "" };
    merged.set(key, {
      part,
      colour: Number(ldColour),
      quantity: (known?.quantity ?? 0) + quantity,
      name: info.name,
      category: info.category,
    });
  }
  return { inventory, items: [...merged.values()], skipped };
}

/** The ID of a set's newest inventory in inventories.csv, if it has one. */
export function newestInventory(inventoriesCsv: string, setNumber: string): string | undefined {
  let best: { id: string; version: number } | undefined;
  for (const r of csvRecords(inventoriesCsv, ["id", "version", "set_num"])) {
    if (r["set_num"] !== setNumber) continue;
    const version = Number(r["version"] ?? 0);
    if (best === undefined || version > best.version) best = { id: r["id"] ?? "", version };
  }
  return best?.id;
}
