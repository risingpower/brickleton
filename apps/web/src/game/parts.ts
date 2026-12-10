// The parts screen: what each set is missing, merged into one order across every set, with the
// Pick a Brick and BrickLink files to download. Facts and files come from core; changes are proposals.
// An element ID (as printed in a booklet's inventory, or in a spreadsheet) fills in the part and
// colours from the local Rebrickable catalogue (pnpm catalogue), and rows can be pasted in bulk.
import { type ElementsFile, lookUpElement, parseElementRows } from "@brickleton/adapters";
import {
  bricklinkWantedList,
  type MissingLine,
  mergeMissing,
  type OwnedSet,
  parsePounds,
  pickABrickFiles,
  piecesBySet,
  type TreasuryCommand,
  type TreasuryState,
} from "@brickleton/core";

/** LDraw colour code -> name and swatch, from the bake's colours.json. */
export type ColourNames = Readonly<Record<string, { readonly name: string; readonly hex: string }>>;

export interface PartsScreen {
  update(state: TreasuryState): void;
  open(): void;
  close(): void;
}

const CSS = `
.parts { top:16px; right:16px; bottom:16px; width:480px; padding:16px 18px; overflow:auto; transition:transform .2s ease; }
.parts[data-closed] { transform:translateX(calc(100% + 48px)); visibility:hidden; transition:transform .2s ease, visibility 0s .2s; }
.parts header { display:flex; align-items:center; justify-content:space-between; margin:-16px -18px 12px; padding:14px 18px 10px;
  position:sticky; top:-16px; background:var(--panel); z-index:1; border-bottom:1px solid var(--line); }
.parts h1 { margin:0; font:700 26px/1 var(--display); }
.parts h2 { margin:18px 0 8px; font:700 16px/1 var(--display); text-transform:uppercase; letter-spacing:.6px; color:var(--quiet); }
.parts table { width:100%; border-collapse:collapse; font:500 13px var(--body); }
.parts td, .parts th { padding:5px 4px; border-top:1px solid var(--line); text-align:left; vertical-align:middle; }
.parts th { font:700 12px var(--display); text-transform:uppercase; letter-spacing:.4px; color:var(--quiet); border-top:0; }
.parts td.n { text-align:right; font:700 14px var(--display); white-space:nowrap; }
.swatch { display:inline-block; width:12px; height:12px; border-radius:3px; border:1px solid rgba(0,0,0,.2); vertical-align:-2px; margin-right:6px; }
.parts .setbox { border-top:1px solid var(--line); padding:10px 0; }
.parts .setbox strong { font:600 15px var(--body); }
.parts .remove { border:0; background:none; color:var(--quiet); cursor:pointer; font:600 16px var(--body); padding:0 4px; }
.parts .downloads { display:flex; gap:6px; flex-wrap:wrap; }
.parts .note, .parts .empty { margin:6px 0 0; font:500 13px/1.4 var(--body); color:var(--quiet); }
.parts input { font:500 14px var(--body); border:1px solid var(--line); border-radius:6px; padding:6px 8px; background:#fff; color:var(--ink); min-width:0; }
.parts input::placeholder { color:#a9b0b5; }
.parts form.line { display:grid; grid-template-columns:1.1fr 1.6fr .6fr auto; gap:6px; margin-top:8px; }
.parts form.line input[name="element"] { grid-column:1 / 3; } .parts form.line input[name="blColour"] { grid-column:3 / 5; }
.parts form.row { display:grid; grid-template-columns:1fr 1fr auto; gap:6px; margin-top:6px; }
.parts details { margin-top:8px; } .parts summary { cursor:pointer; font:600 13px var(--body); color:var(--quiet); }
.parts textarea { width:100%; box-sizing:border-box; min-height:96px; margin:6px 0; font:500 13px/1.4 ui-monospace, monospace;
  border:1px solid var(--line); border-radius:6px; padding:6px 8px; background:#fff; color:var(--ink); resize:vertical; }
.parts .name { display:block; font:500 12px var(--body); color:var(--quiet); }
.parts .credit { margin-top:24px; font:500 12px var(--body); color:var(--quiet); }
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function input(name: string, placeholder: string, value = ""): HTMLInputElement {
  const i = el("input");
  i.name = name;
  i.placeholder = placeholder;
  i.value = value;
  i.autocomplete = "off";
  return i;
}

function button(label: string, kind: "act" | "quiet", onClick?: () => void, type: "button" | "submit" = "button") {
  const b = el("button", kind, label);
  b.type = type;
  if (onClick) b.addEventListener("click", onClick);
  return b;
}

function download(name: string, type: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const today = (): string => new Date().toISOString().slice(0, 10);

export function createPartsScreen(
  colours: ColourNames,
  propose: (command: TreasuryCommand) => boolean,
  toast: (message: string) => void,
  onToggle: (open: boolean) => void,
): PartsScreen {
  const style = el("style");
  style.textContent = CSS;
  document.head.append(style);
  const drawer = el("aside", "hud panel parts");
  drawer.toggleAttribute("data-closed", true);
  // Colour names to pick from, as "4 · Red".
  const list = el("datalist");
  list.id = "ldraw-colours";
  for (const [code, c] of Object.entries(colours)) {
    const o = el("option");
    o.value = `${code} · ${c.name}`;
    list.append(o);
  }
  document.body.append(drawer, list);
  let state: TreasuryState | undefined;
  // The element catalogue is large (about 8 MB), so it loads the first time the screen opens.
  let elements: ElementsFile | undefined;
  let elementsLoading: Promise<void> | undefined;
  const loadElements = (): Promise<void> => {
    elementsLoading ??= fetch("/local-data/catalogue/elements.json")
      .then((r) => (r.ok ? (r.json() as Promise<ElementsFile>) : undefined))
      .then((file) => {
        elements = file;
        render();
      })
      .catch(() => undefined);
    return elementsLoading;
  };
  const partName = (part: string): string =>
    elements !== undefined && Object.hasOwn(elements.names, part) ? (elements.names[part] ?? "") : "";

  const colourLabel = (code: number): HTMLElement => {
    const c = colours[String(code)];
    const span = el("span");
    const sw = el("i", "swatch");
    sw.style.background = c?.hex ?? "#ccc";
    span.append(sw, c ? c.name : `Colour ${code}`);
    return span;
  };
  /** "4", "4 · Red" or "Red" to a colour code. */
  const parseColour = (text: string): number | undefined => {
    const t = text.trim();
    const code = /^(\d+)/.exec(t)?.[1];
    if (code !== undefined) return Number(code);
    const found = Object.entries(colours).find(([, c]) => c.name.toLowerCase() === t.toLowerCase());
    return found ? Number(found[0]) : undefined;
  };

  /** Rows pasted from a spreadsheet: element ID first, quantity last. */
  const pasteRows = (setId: string, lines: readonly MissingLine[]): HTMLElement => {
    const details = el("details");
    const area = el("textarea");
    area.placeholder = "Element ID, description, quantity: one piece per row, as copied from a spreadsheet";
    const add = button("Add rows", "quiet", () => {
      if (elements === undefined) {
        toast("No element catalogue: run pnpm catalogue on Rebrickable's downloads first");
        return;
      }
      const file = elements;
      const { rows, skipped } = parseElementRows(area.value);
      const unknown: string[] = [];
      const added: MissingLine[] = [];
      for (const row of rows) {
        const found = lookUpElement(file, row.element);
        if (found === undefined) {
          unknown.push(row.element);
          continue;
        }
        added.push({
          part: found.part,
          colour: found.colour,
          quantity: row.quantity,
          elementId: row.element,
          bricklinkItem: found.bricklinkItem,
          ...(found.bricklinkColour === undefined ? {} : { bricklinkColour: found.bricklinkColour }),
        });
      }
      if (added.length === 0) {
        toast(rows.length === 0 ? "No rows with an element ID first" : `Element IDs not known: ${unknown.join(", ")}`);
        return;
      }
      // The same element on two rows is added twice: say so, as it is often a row copied by mistake.
      const twice = [...new Set(rows.map((r) => r.element).filter((e, i, all) => all.indexOf(e) !== i))];
      if (!propose({ kind: "set-missing", set: setId, lines: [...lines, ...added] })) return;
      area.value = [...unknown, ...skipped].join("\n");
      const pieces = added.reduce((n, l) => n + l.quantity, 0);
      toast(
        [
          `Added ${added.length} row(s), ${pieces} piece(s)`,
          unknown.length > 0 ? `${unknown.length} element ID(s) not known, left in the box` : "",
          skipped.length > 0 ? `${skipped.length} row(s) not understood, left in the box` : "",
          twice.length > 0 ? `on more than one row: ${twice.join(", ")}` : "",
        ]
          .filter((t) => t !== "")
          .join(". "),
      );
    });
    details.append(el("summary", "", "Paste rows from a spreadsheet"), area, add);
    return details;
  };

  const render = (): void => {
    if (state === undefined) return;
    const s = state;
    const held = s.order.map((id) => s.sets[id]).filter((x): x is OwnedSet => x !== undefined && x.stage !== "sold");
    const header = el("header");
    header.append(
      el("h1", "", "Parts"),
      button("Close", "quiet", () => close()),
    );

    const sets = held.map((set) => {
      const lines = s.missing[set.id] ?? [];
      const box = el("div", "setbox");
      const count = lines.reduce((n, l) => n + l.quantity, 0);
      box.append(
        el("strong", "", set.name),
        el("span", "note", `  ${count === 0 ? "nothing missing recorded" : `${count} missing`}`),
      );
      if (lines.length > 0) {
        const table = el("table");
        lines.forEach((line, i) => {
          const tr = el("tr");
          const part = el("td", "", line.part);
          const name = partName(line.part);
          if (name !== "") part.append(el("span", "name", name));
          const colour = el("td");
          colour.append(colourLabel(line.colour));
          const remove = el("td");
          const x = button("×", "quiet", () => {
            propose({ kind: "set-missing", set: set.id, lines: lines.filter((_, j) => j !== i) });
          });
          x.className = "remove";
          x.title = "Not missing after all";
          remove.append(x);
          tr.append(part, colour, el("td", "n", `× ${line.quantity}`), remove);
          table.append(tr);
        });
        box.append(table);
      }
      const form = el("form", "line");
      const colourInput = input("colour", "Colour");
      colourInput.setAttribute("list", "ldraw-colours");
      form.append(
        input("part", "Part, e.g. 3001"),
        colourInput,
        input("quantity", "Qty", "1"),
        button("Add", "quiet", undefined, "submit"),
        // For the order files: Pick a Brick wants the element ID, BrickLink its own colour number.
        input("element", "Element ID (Pick a Brick)"),
        input("blColour", "BrickLink colour"),
      );
      // A known element ID fills in the rest.
      let blItem: string | undefined;
      const elementInput = form.querySelector<HTMLInputElement>('input[name="element"]');
      elementInput?.addEventListener("change", () => {
        const found = elements === undefined ? undefined : lookUpElement(elements, elementInput.value.trim());
        blItem = found?.bricklinkItem;
        if (found === undefined) return;
        const set = (name: string, value: string): void => {
          const field = form.querySelector<HTMLInputElement>(`input[name="${name}"]`);
          if (field) field.value = value;
        };
        set("part", found.part);
        set("colour", `${found.colour} · ${colours[String(found.colour)]?.name ?? ""}`.replace(/ · $/, ""));
        set("blColour", found.bricklinkColour === undefined ? "" : String(found.bricklinkColour));
        toast(found.name === "" ? `Element ${elementInput.value.trim()} found` : found.name);
      });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const data = new FormData(form);
        const part = String(data.get("part") ?? "").trim();
        const colour = parseColour(String(data.get("colour") ?? ""));
        const quantity = Number(String(data.get("quantity") ?? ""));
        if (part === "") return toast("Which part? Type its number, e.g. 3001");
        if (colour === undefined) return toast("Pick a colour from the list");
        if (!Number.isInteger(quantity) || quantity < 1) return toast("Quantity is a whole number");
        const element = String(data.get("element") ?? "").trim();
        const blColour = String(data.get("blColour") ?? "").trim();
        if (blColour !== "" && !/^\d+$/.test(blColour)) return toast("A BrickLink colour is a number, e.g. 5 for red");
        if (element !== "" && !/^\d+$/.test(element)) return toast("An element ID is a number, e.g. 300121");
        const line: MissingLine = {
          part,
          colour,
          quantity,
          ...(element === "" ? {} : { elementId: element }),
          // BrickLink's item number is the element's when it was looked up, else the part number.
          ...(blColour === "" ? {} : { bricklinkColour: Number(blColour), bricklinkItem: blItem ?? part }),
        };
        propose({ kind: "set-missing", set: set.id, lines: [...lines, line] });
      });
      box.append(form, pasteRows(set.id, lines));
      if (set.stage === "unchecked") {
        box.append(
          button("Checked: nothing missing", "quiet", () => propose({ kind: "set-missing", set: set.id, lines: [] })),
        );
      }
      return box;
    });

    const order = mergeMissing(held.map((set) => ({ setId: set.id, lines: s.missing[set.id] ?? [] })));
    const orderBox = el("div");
    if (order.lines.length === 0)
      orderBox.append(el("p", "empty", "Nothing to order: no set has missing pieces recorded."));
    else {
      const table = el("table");
      const head = el("tr");
      head.append(el("th", "", "Part"), el("th", "", "Colour"), el("th", "", "Sets"), el("th", "", "Qty"));
      table.append(head);
      for (const line of order.lines) {
        const tr = el("tr");
        const colour = el("td");
        colour.append(colourLabel(line.colour));
        tr.append(
          el("td", "", line.part),
          colour,
          el("td", "", line.bySet.map((b) => s.sets[b.setId]?.name ?? b.setId).join(", ")),
          el("td", "n", String(line.quantity)),
        );
        table.append(tr);
      }
      const pab = pickABrickFiles(order);
      const bl = bricklinkWantedList(order);
      const downloads = el("div", "downloads");
      downloads.append(
        button("Pick a Brick CSV", "act", () => {
          pab.files.forEach((f, i) => {
            download(`pick-a-brick${pab.files.length > 1 ? `-${i + 1}` : ""}.csv`, "text/csv", f.csv);
          });
        }),
        button("Pick a Brick JSON", "quiet", () => {
          pab.files.forEach((f, i) => {
            download(`pick-a-brick${pab.files.length > 1 ? `-${i + 1}` : ""}.json`, "application/json", f.json);
          });
        }),
        button("BrickLink wanted list", "quiet", () => download("wanted-list.xml", "application/xml", bl.xml)),
      );
      const total = order.lines.reduce((n, l) => n + l.quantity, 0);
      orderBox.append(
        el(
          "p",
          "note",
          `${total} pieces of ${order.lines.length} kinds, for ${order.setIds.filter((id) => (s.missing[id]?.length ?? 0) > 0).length} sets.`,
        ),
        table,
        downloads,
      );
      if (pab.missingElementId.length > 0) {
        orderBox.append(
          el(
            "p",
            "note",
            `${pab.missingElementId.length} line(s) have no element ID, so they are not in the Pick a Brick file.`,
          ),
        );
      }
      if (bl.missingBricklinkId.length > 0) {
        orderBox.append(
          el(
            "p",
            "note",
            `${bl.missingBricklinkId.length} line(s) have no BrickLink IDs, so they are not in the wanted list.`,
          ),
        );
      }
      const record = el("form", "row");
      record.append(
        input("cost", "Order cost, e.g. £12.40"),
        input("date", "YYYY-MM-DD", today()),
        button("Record order", "act", undefined, "submit"),
      );
      record.addEventListener("submit", (event) => {
        event.preventDefault();
        const data = new FormData(record);
        const cost = parsePounds(String(data.get("cost") ?? ""));
        if (cost === undefined || cost < 0) return toast("The cost is an amount in pounds");
        const needs = piecesBySet(order)
          .filter((n) => n.quantity > 0)
          .map((n) => ({ set: n.setId, pieces: n.quantity }));
        if (propose({ kind: "order-parts", date: String(data.get("date") ?? ""), cost, needs })) {
          toast("Order recorded: its cost is split across the sets by the pieces each needs");
        }
      });
      orderBox.append(el("p", "note", "When you place the order, record what it cost:"), record);
    }

    const loose = el("form", "line");
    const looseColour = input("colour", "Colour");
    looseColour.setAttribute("list", "ldraw-colours");
    loose.append(
      input("part", "Part"),
      looseColour,
      input("quantity", "Qty", "1"),
      button("Found", "quiet", undefined, "submit"),
    );
    loose.addEventListener("submit", (event) => {
      event.preventDefault();
      const data = new FormData(loose);
      const colour = parseColour(String(data.get("colour") ?? ""));
      const quantity = Number(String(data.get("quantity") ?? ""));
      if (colour === undefined) return toast("Pick a colour from the list");
      propose({ kind: "found-loose", part: String(data.get("part") ?? ""), colour, quantity });
    });

    drawer.replaceChildren(
      header,
      el("h2", "", "Missing pieces"),
      ...(held.length === 0 ? [el("p", "empty", "No sets yet: add one in the Treasurer.")] : sets),
      el("h2", "", "One order for everything"),
      orderBox,
      el("h2", "", "Found in the loose bin"),
      el("p", "note", "A piece you find goes to the set it brings closest to complete."),
      loose,
      el(
        "p",
        "credit",
        "Element, part and set data, and the set pictures on crates, from Rebrickable (rebrickable.com).",
      ),
    );
  };

  const open = (): void => {
    void loadElements();
    drawer.toggleAttribute("data-closed", false);
    onToggle(true);
  };
  const close = (): void => {
    drawer.toggleAttribute("data-closed", true);
    onToggle(false);
  };

  return {
    update(next) {
      state = next;
      render();
    },
    open,
    close,
  };
}
