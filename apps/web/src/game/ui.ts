// The mayor's panels, in the UI chrome: quiet light panels (#F7F7F4, 1px border, soft
// shadow) so the world carries the colour; Barlow for the UI, Barlow Condensed for headings and
// numbers; ink #1E2329, teal #0F7B6C for actions.
import {
  BUILD_TYPES,
  type BuildId,
  type BuildType,
  footprintAt,
  inStorage,
  type PlacementId,
  type TownState,
  type Turns,
  whyNot,
} from "@brickleton/core";

export const TYPE_NAMES: Readonly<Record<BuildType, string>> = {
  building: "Building",
  waterfront: "Waterfront building",
  vehicle: "Vehicle",
  boat: "Boat",
  aircraft: "Aircraft",
  prop: "Small item",
};

/** Where a build of a type goes, in words. */
export function whereItGoes(type: BuildType | undefined): string {
  switch (type) {
    case "building":
      return "on grass, near a road";
    case "waterfront":
      return "on grass with its pier over water, near a road";
    case "prop":
      return "on grass or a road, or on or in another build";
    case "vehicle":
      return "on a road";
    case "boat":
      return "on water";
    default:
      return "on grass";
  }
}

export interface HudActions {
  place(build: BuildId): void;
  move(): void;
  turn(): void;
  store(): void;
  deselect(): void;
  cancel(): void;
  /** Opens the selected build (close up, brick by brick), or closes it if it is open. */
  open(): void;
  /** Says what the selected build is. */
  setType(type: BuildType): void;
  /** Puts a build in or on the selected one. */
  putIn(build: BuildId): void;
  /** Moors a boat at the selected (waterfront) build. */
  moor(boat: BuildId): void;
  /** Opens the selected crate: its set's generated stand-in takes its place. */
  unpack(): void;
  /** Builds the selected crate's set on the Build screen; the build takes the crate's place. */
  buildCrate(): void;
  /** Takes a parked build out, to be placed. */
  takeOut(build: BuildId): void;
  /** Adds a free build (by its model key) to town storage. */
  bringFree(key: string): void;
  /** Takes the wheel of the selected vehicle (or hands it back). */
  drive(): void;
}

/** Whether the selected build can be driven, flown or sailed, and whether it is now. */
export interface Drivable {
  readonly how: "drive" | "fly" | "sail";
  readonly driving: boolean;
  /** Seen from the seat rather than from behind. */
  readonly inCar: boolean;
}

/** What the selected build holds, and what could go in it or moor at it. */
export interface Inside {
  readonly contents: readonly { readonly id: BuildId; readonly name: string }[];
  readonly canPutIn: readonly { readonly id: BuildId; readonly name: string }[];
  readonly canMoor: readonly { readonly id: BuildId; readonly name: string }[];
}

export interface Hud {
  update(
    state: TownState,
    selected: PlacementId | undefined,
    placing:
      | {
          build: BuildId;
          placement?: PlacementId;
          turns: Turns;
          at?: { x: number; z: number };
          advice?: string;
          /** A gentle word about the zone it suits (never a reason it can't go). */
          note?: string;
        }
      | undefined,
    opened: boolean,
    inside?: Inside,
    drivable?: Drivable,
  ): void;
  toast(message: string): void;
}

const CSS = `
:root { --panel:#f7f7f4; --ink:#1e2329; --quiet:#5b6670; --line:#d6dad6; --accent:#0f7b6c; --orange:#e07a1f;
  --display:"Barlow Condensed","Arial Narrow",system-ui,sans-serif; --body:Barlow,system-ui,-apple-system,sans-serif; }
.hud { position:fixed; font-family:var(--body); color:var(--ink); }
/* A panel's own display (flex, grid) must not override its hidden attribute. */
.hud[hidden] { display:none !important; }
.panel { background:var(--panel); border:1px solid var(--line); border-radius:10px;
  box-shadow:0 10px 30px rgba(30,35,41,.12), 0 1px 2px rgba(30,35,41,.08); }
.brand { top:16px; left:16px; padding:12px 16px; }
.brand h1 { margin:0; font:700 26px/1 var(--display); letter-spacing:.2px; }
.brand p { margin:4px 0 0; font:500 13px/1.3 var(--body); color:var(--quiet); }
.brand b { font:700 15px var(--display); color:var(--ink); }
.storage { top:104px; left:16px; width:248px; padding:12px; max-height:calc(100vh - 220px); overflow:auto; }
.storage h2, .selection h2 { margin:0 0 8px; font:700 16px/1 var(--display); text-transform:uppercase; letter-spacing:.6px; color:var(--quiet); }
.storage .free-heading { margin-top:10px; }
.storage .empty { margin:0; font:500 13px/1.4 var(--body); color:var(--quiet); }
.card { display:flex; align-items:center; gap:8px; padding:8px 0; border-top:1px solid var(--line); }
.card:first-of-type { border-top:0; }
.card .name { flex:1; min-width:0; }
.card .name strong { display:block; font:600 14px/1.2 var(--body); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.card .name span { font:600 12px var(--display); color:var(--quiet); }
button.act { border:0; border-radius:8px; background:var(--accent); color:#fff; font:600 13px var(--body);
  height:32px; padding:0 12px; cursor:pointer; }
button.act:hover { filter:brightness(1.08); }
button.quiet { border:1px solid var(--line); border-radius:8px; background:#fff; color:var(--ink); font:600 13px var(--body);
  height:32px; padding:0 12px; cursor:pointer; }
button:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.selection { left:16px; bottom:16px; padding:12px 14px; min-width:260px; }
.selection .row { display:flex; gap:8px; margin-top:10px; }
.selection strong { font:700 20px/1 var(--display); }
.selection .what { display:flex; align-items:center; gap:8px; margin-top:8px; font:600 13px var(--body); color:var(--quiet); }
.selection select { font:600 14px var(--body); border:1px solid var(--line); border-radius:6px; padding:4px 6px; background:#fff; color:var(--ink); }
.selection .where { margin-top:4px; font:500 13px var(--body); color:var(--quiet); }
.selection .holds { margin-top:10px; padding-top:8px; border-top:1px solid var(--line); display:flex; flex-direction:column; gap:6px; }
.selection .holds .item { display:flex; align-items:center; justify-content:space-between; gap:8px; font:600 13px var(--body); }
.selection .holds .put { display:flex; gap:6px; align-items:center; }
.selection .holds .put select { flex:1; min-width:0; }
.hint { left:50%; bottom:20px; transform:translateX(-50%); padding:10px 16px; font:500 14px var(--body); white-space:nowrap; }
.hint kbd { font:700 12px var(--display); border:1px solid var(--line); border-bottom-width:2px; border-radius:4px; padding:1px 5px; background:#fff; }
.hint .why { color:#b3261e; font-weight:600; }
.toolbar { top:16px; right:16px; display:flex; padding:4px; gap:2px; }
.toolbar button { height:38px; padding:0 14px; border:0; border-radius:7px; background:transparent; font:700 18px var(--display); color:var(--ink); cursor:pointer; }
.toolbar button:hover { background:#ebede8; }
.brushes { top:72px; right:16px; display:flex; gap:6px; padding:8px; align-items:center; }
.brushes .brush { height:34px; padding:0 12px; border-radius:8px; border:2px solid transparent; font:600 13px var(--body); cursor:pointer; color:#fff; }
.brushes .grass { background:#3f8f3b; } .brushes .road { background:#5b5f63; } .brushes .water { background:#2a6cc4; }
.brushes .sand { background:#c9b27a; } .brushes .paving { background:#8d918b; }
.brushes .zone { color:var(--ink); background:#fff; border-color:var(--line); }
.brushes .zone.homes { box-shadow:inset 0 -4px 0 #f2c82f; } .brushes .zone.shops { box-shadow:inset 0 -4px 0 #2f9bff; }
.brushes .zone.industry { box-shadow:inset 0 -4px 0 #a06bd6; } .brushes .zone.park { box-shadow:inset 0 -4px 0 #2fcf6b; }
.brushes .brush.quiet { color:var(--ink); background:#fff; border-color:var(--line); }
.brushes .gap { width:1px; align-self:stretch; background:var(--line); margin:0 4px; }
.brushes { flex-wrap:wrap; max-width:calc(100vw - 32px); }
.brushes .brush[data-on] { border-color:var(--ink); box-shadow:0 0 0 2px #fff inset; }
.toast { left:50%; top:20px; transform:translateX(-50%); padding:10px 16px; font:600 14px var(--body);
  border-left:4px solid var(--orange); transition:opacity .25s; }
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(label: string, kind: "act" | "quiet", onClick: () => void, title = ""): HTMLButtonElement {
  const b = el("button", kind, label);
  b.type = "button";
  if (title) b.title = title;
  b.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
  return b;
}

export function createHud(actions: HudActions, freeBuilds: readonly { key: string; name: string }[] = []): Hud {
  const fonts = document.createElement("link");
  fonts.rel = "stylesheet";
  fonts.href =
    "https://fonts.googleapis.com/css2?family=Barlow:wght@500;600;700&family=Barlow+Condensed:wght@600;700&family=Newsreader:opsz,wght@6..72,600&display=swap";
  document.head.append(fonts);
  const style = el("style");
  style.textContent = CSS;
  document.head.append(style);

  const brand = el("div", "hud panel brand");
  const title = el("h1", "", "Brickleton");
  const summary = el("p");
  brand.append(title, summary);

  const storage = el("div", "hud panel storage");
  const selection = el("div", "hud panel selection");
  const hint = el("div", "hud panel hint");
  const toast = el("div", "hud panel toast");
  toast.style.opacity = "0";
  document.body.append(brand, storage, selection, hint, toast);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;

  return {
    update(state, selected, placing, opened, inside, drivable) {
      const placed = Object.keys(state.placements).length;
      const stored = inStorage(state);
      summary.replaceChildren(
        "Mayor · ",
        el("b", "", String(placed)),
        ` in town · `,
        el("b", "", String(stored.length)),
        " in storage",
      );

      storage.replaceChildren(el("h2", "", "Storage"));
      if (stored.length === 0) {
        storage.append(
          el(
            "p",
            "empty",
            placed === 0
              ? "Nothing here yet. Add a set in the Treasurer and it arrives here, ready to place."
              : "Everything is out in town.",
          ),
        );
      }
      // The user's own free builds not yet in town, ready to bring in (one built for a crate is in town as the crate's
      // build, under the crate's id).
      const inTown = new Set(Object.values(state.builds).map((b) => b.model));
      const notInTown = freeBuilds.filter((f) => state.builds[f.key] === undefined && !inTown.has(f.key));
      if (notInTown.length > 0) {
        storage.append(el("h2", "free-heading", "Your builds"));
        for (const free of notInTown) {
          const card = el("div", "card");
          const name = el("div", "name");
          name.append(el("strong", "", free.name), el("span", "", "free build"));
          card.append(
            name,
            button("Bring to town", "quiet", () => actions.bringFree(free.key)),
          );
          storage.append(card);
        }
        storage.append(el("h2", "free-heading", "Ready to place"));
      }
      for (const build of stored) {
        const card = el("div", "card");
        const name = el("div", "name");
        name.append(
          el("strong", "", build.name),
          el(
            "span",
            "",
            `${build.type === undefined ? "" : `${TYPE_NAMES[build.type]} · `}${build.footprint.width} × ${build.footprint.depth} studs`,
          ),
        );
        card.append(
          name,
          button("Place", "act", () => actions.place(build.id)),
        );
        storage.append(card);
      }

      const p = selected === undefined ? undefined : state.placements[selected];
      const build = p === undefined ? undefined : state.builds[p.build];
      selection.hidden = p === undefined || build === undefined || placing !== undefined;
      if (p && build) {
        const area = footprintAt(build.footprint, p.x, p.z, p.turns);
        const row = el("div", "row");
        if (drivable !== undefined) {
          const verb = { drive: "Drive", fly: "Fly", sail: "Sail" }[drivable.how];
          row.append(
            drivable.driving
              ? button("Stop", "act", actions.drive, "Esc: it goes back to its spot")
              : button(verb, "act", actions.drive, `${verb} it yourself: W A S D or the arrows`),
          );
        }
        row.append(
          build.model === undefined && build.set !== undefined
            ? button("Open crate", "act", actions.unpack, "Unpack it: a stand-in made from the set's parts list")
            : button(opened ? "Close" : "Open", "act", actions.open, "Double-click a build to open it"),
          ...(build.model === undefined && build.set !== undefined
            ? [
                button(
                  "Build it",
                  "quiet",
                  actions.buildCrate,
                  "Build it brick by brick: from the set's own parts, or step by step from its booklet",
                ),
              ]
            : []),
          button("Move", "quiet", actions.move, "Drag it, or click Move"),
          button("Turn", "quiet", actions.turn, "R"),
          button("Store", "quiet", actions.store, "Delete"),
          button("Done", "quiet", actions.deselect, "Esc"),
        );
        // What it is, which decides where it may stand.
        const what = el("label", "what", "It's a");
        const picker = el("select");
        for (const t of BUILD_TYPES) {
          const option = el("option", "", TYPE_NAMES[t]);
          option.value = t;
          option.selected = build.type === t;
          picker.append(option);
        }
        if (build.type === undefined) {
          const option = el("option", "", "Choose…");
          option.value = "";
          option.selected = true;
          picker.prepend(option);
        }
        picker.addEventListener("change", () => {
          const type = BUILD_TYPES.find((t) => t === picker.value);
          if (type !== undefined) actions.setType(type);
        });
        what.append(picker);
        // What it holds, and what can go in it or moor at it.
        const holds = el("div", "holds");
        for (const item of inside?.contents ?? []) {
          const line = el("div", "item");
          line.append(
            el("span", "", `In it: ${item.name}`),
            button("Take out", "quiet", () => actions.takeOut(item.id)),
          );
          holds.append(line);
        }
        const chooser = (label: string, options: Inside["canPutIn"], act: (id: BuildId) => void) => {
          if (options.length === 0) return;
          const line = el("div", "put");
          const pick = el("select");
          for (const o of options) {
            const option = el("option", "", o.name);
            option.value = o.id;
            pick.append(option);
          }
          line.append(
            pick,
            button(label, "quiet", () => act(pick.value)),
          );
          holds.append(line);
        };
        chooser("Put in", inside?.canPutIn ?? [], actions.putIn);
        chooser("Moor here", inside?.canMoor ?? [], actions.moor);
        selection.replaceChildren(
          el("h2", "", opened ? "Open" : "Selected"),
          el("strong", "", build.name),
          what,
          el("div", "where", `Goes ${whereItGoes(build.type)} · ${area.width} × ${area.depth} studs`),
          row,
          ...(holds.childElementCount > 0 ? [holds] : []),
        );
      }

      hint.hidden = placing === undefined && drivable?.driving !== true;
      if (drivable?.driving === true && placing === undefined) {
        const kbd = (key: string) => el("kbd", "", key);
        hint.replaceChildren(
          kbd("W"),
          kbd("S"),
          " go and back · ",
          kbd("A"),
          kbd("D"),
          " steer · ",
          ...(drivable.how === "fly" ? [kbd("E"), kbd("Q"), " up and down · "] : []),
          kbd("V"),
          drivable.inCar ? " from behind · " : " from the seat · ",
          kbd("Esc"),
          " stops",
        );
      }
      if (placing) {
        const why =
          placing.advice ??
          (placing.at === undefined
            ? "Move the pointer over the town"
            : whyNot(state, placing.build, placing.at.x, placing.at.z, placing.turns, placing.placement));
        const kbd = (key: string) => el("kbd", "", key);
        hint.replaceChildren(
          "Green outlines show where it fits · Click or ",
          kbd("Enter"),
          " to put it down · ",
          kbd("R"),
          " turns · ",
          kbd("Esc"),
          " cancels",
          ...(why === undefined ? [] : [" · ", el("span", "why", why)]),
          ...(why === undefined && placing.note !== undefined ? [" · ", el("span", "note", placing.note)] : []),
        );
      }
    },
    toast(message) {
      toast.textContent = message;
      toast.style.opacity = "1";
      if (toastTimer !== undefined) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        toast.style.opacity = "0";
      }, 2400);
    },
  };
}
