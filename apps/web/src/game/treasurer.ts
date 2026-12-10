// Treasurer mode: the money side, as a drawer over the town. Everything shown is read from core
// (the ledger and the set records); every change is a proposal core accepts or rejects.
import {
  balances,
  formatPence,
  goalJar,
  type OwnedSet,
  type Pence,
  parsePounds,
  profitAndLoss,
  type Stage,
  type TreasuryCommand,
  type TreasuryState,
} from "@brickleton/core";

export interface Treasurer {
  update(state: TreasuryState): void;
  open(): void;
  close(): void;
  readonly isOpen: () => boolean;
}

const CSS = `
.treasurer { top:16px; right:16px; bottom:16px; width:440px; padding:16px 18px; overflow:auto; transition:transform .2s ease; }
.treasurer[data-closed] { transform:translateX(calc(100% + 48px)); visibility:hidden; transition:transform .2s ease, visibility 0s .2s; }
.treasurer header { display:flex; align-items:center; justify-content:space-between; margin:-16px -18px 12px; padding:14px 18px 10px;
  position:sticky; top:-16px; background:var(--panel); z-index:1; border-bottom:1px solid var(--line); }
.treasurer input::placeholder { color:#a9b0b5; }
.treasurer h1 { margin:0; font:700 26px/1 var(--display); }
.treasurer h2 { margin:18px 0 8px; font:700 16px/1 var(--display); text-transform:uppercase; letter-spacing:.6px; color:var(--quiet); }
.treasurer .refresh { margin-top:8px; width:100%; }
.tiles { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
.tile { background:#fff; border:1px solid var(--line); border-radius:8px; padding:10px 12px; }
.tile span { display:block; font:600 12px var(--body); color:var(--quiet); }
.tile b { font:700 24px/1.2 var(--display); }
.money-up { color:var(--accent); } .money-down { color:#b3261e; }
.jar .bar { height:14px; border-radius:7px; background:#e4e7e2; overflow:hidden; margin:6px 0 4px; }
.jar .bar i { display:block; height:100%; background:linear-gradient(90deg,#f2c82f,#e07a1f); }
.jar p, .note { margin:0; font:500 13px/1.4 var(--body); color:var(--quiet); }
.set { border-top:1px solid var(--line); padding:10px 0; }
.set .top { display:flex; justify-content:space-between; gap:8px; align-items:baseline; }
.set strong { font:600 15px var(--body); }
.set small { font:600 12px var(--display); color:var(--quiet); }
.set .figures { display:flex; gap:14px; margin-top:4px; font:600 13px var(--display); color:var(--quiet); }
.set .figures b { color:var(--ink); }
.set .row { display:flex; gap:6px; margin-top:8px; flex-wrap:wrap; }
.pill { font:700 11px var(--display); text-transform:uppercase; letter-spacing:.5px; padding:3px 7px; border-radius:999px; white-space:nowrap; }
.pill.unchecked { background:#ece6da; color:#7a5b2e; } .pill.missing { background:#fde7d2; color:#9a4a07; }
.pill.complete { background:#d9efe9; color:#0f5f54; } .pill.listed { background:#dde7ff; color:#2348b5; }
.pill.sold { background:#e6e6e6; color:#555; }
form.inline { display:grid; grid-template-columns:1fr 1fr; gap:6px; margin-top:8px; }
form.inline label { font:600 12px var(--body); color:var(--quiet); display:flex; flex-direction:column; gap:2px; }
form.inline textarea { font:500 14px var(--body); border:1px solid var(--line); border-radius:6px; padding:6px 8px; resize:vertical; }
form.inline textarea::placeholder { color:#a9b0b5; }
form.inline input, form.inline select, .set select { font:500 14px var(--body); border:1px solid var(--line); border-radius:6px; padding:6px 8px; background:#fff; color:var(--ink); }
form.inline .wide { grid-column:1 / -1; }
form.inline .amount { position:relative; display:flex; }
form.inline .amount input { flex:1; min-width:0; padding-left:22px; }
form.inline .amount .sign { position:absolute; left:9px; top:50%; transform:translateY(-50%); font:500 14px var(--body); color:var(--quiet); pointer-events:none; }
`;

const STAGE_LABEL: Record<Stage, string> = {
  unchecked: "Not checked yet",
  missing: "Missing pieces",
  complete: "Complete",
  listed: "Listed for sale",
  sold: "Sold",
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function money(amount: Pence | undefined, signed = false): HTMLElement {
  if (amount === undefined) return el("b", "", "—");
  const b = el("b", signed ? (amount < 0 ? "money-down" : "money-up") : "", formatPence(amount));
  return b;
}

function field(label: string, input: HTMLElement, wide = false): HTMLLabelElement {
  const l = el("label", wide ? "wide" : "", label);
  l.append(input);
  return l;
}

function input(name: string, placeholder = "", value = ""): HTMLInputElement {
  const i = el("input");
  i.name = name;
  i.placeholder = placeholder;
  i.value = value;
  i.autocomplete = "off";
  return i;
}

/**
 * A money field: the pound sign stands in front, so only the amount is typed. Amounts are pounds
 * for now; a currency setting comes later.
 */
function amount(name: string, placeholder: string, value = ""): HTMLSpanElement {
  const wrap = el("span", "amount");
  const i = input(name, placeholder, value);
  i.inputMode = "decimal";
  wrap.append(el("span", "sign", "£"), i);
  return wrap;
}

function button(label: string, kind: "act" | "quiet", onClick?: () => void, type: "button" | "submit" = "button") {
  const b = el("button", kind, label);
  b.type = type;
  if (onClick) b.addEventListener("click", onClick);
  return b;
}

const today = (): string => new Date().toISOString().slice(0, 10);

export function createTreasurer(
  propose: (command: TreasuryCommand) => boolean,
  toast: (m: string) => void,
  onToggle: (open: boolean) => void,
): Treasurer {
  const style = el("style");
  style.textContent = CSS;
  document.head.append(style);
  const drawer = el("aside", "hud panel treasurer");
  drawer.toggleAttribute("data-closed", true);
  document.body.append(drawer);

  let state: TreasuryState | undefined;
  let catalogue: Readonly<Record<string, { name: string; theme: string }>> = {};
  fetch("/local-data/catalogue/sets.json")
    .then((r) => (r.ok ? r.json() : {}))
    .then((c: typeof catalogue) => {
      catalogue = c;
    })
    .catch(() => undefined);
  /** A refresh in flight; kept outside render, which rebuilds the button on every change. */
  let refreshing = false;
  let selling: string | undefined;

  const pounds = (form: HTMLFormElement, name: string, optional = false): Pence | undefined | null => {
    const raw = String(new FormData(form).get(name) ?? "").trim();
    if (raw === "" && optional) return null;
    const value = parsePounds(raw);
    if (value === undefined || value < 0) {
      toast(`"${raw}" isn't an amount: amounts are in pounds, e.g. 24.99`);
      return undefined;
    }
    return value;
  };

  const render = (): void => {
    if (state === undefined) return;
    const s = state;
    const sets = s.order.map((id) => s.sets[id]).filter((x): x is OwnedSet => x !== undefined);
    const pnl = profitAndLoss(sets, s.journal);
    const cash = balances(s.journal).cash;

    const header = el("header");
    header.append(
      el("h1", "", "Treasurer"),
      button("Close", "quiet", () => close()),
    );

    const tiles = el("div", "tiles");
    const tile = (label: string, value: HTMLElement) => {
      const t = el("div", "tile");
      t.append(el("span", "", label), value);
      return t;
    };
    tiles.append(
      tile("Portfolio value", money(pnl.portfolioValue)),
      tile("Paper profit", money(pnl.paperProfit, true)),
      tile("Banked profit", money(pnl.bankedProfit, true)),
      tile("Cash", money(cash, true)),
    );
    const refresh = button(refreshing ? "Valuing…" : "Refresh values from BrickEconomy", "quiet", () => {
      if (refreshing) return;
      refreshing = true;
      render();
      refreshValues(sets).finally(() => {
        refreshing = false;
        render();
      });
    });
    refresh.disabled = refreshing;
    refresh.className = "quiet refresh";
    const unvalued =
      pnl.unvaluedSets > 0 ? el("p", "note", `${pnl.unvaluedSets} set(s) have no value yet and are left out.`) : "";

    // The goal jar (kid-facing): a share of banked profit, 1 stud = 1p.
    const jarBox = el("div", "jar");
    if (s.goal) {
      const jar = goalJar({
        bankedProfit: pnl.bankedProfit,
        shareBasisPoints: s.jarShare,
        goal: s.goal,
        spent: s.jarSpent,
      });
      const bar = el("div", "bar");
      const fill = el("i");
      fill.style.width = `${jar.percent}%`;
      bar.append(fill);
      jarBox.append(
        el("strong", "", s.goal.name),
        bar,
        el(
          "p",
          "",
          jar.full
            ? "The jar is full!"
            : `${jar.studs.toLocaleString("en-GB")} studs in the jar · ${jar.needed.toLocaleString("en-GB")} to go`,
        ),
      );
    } else {
      jarBox.append(el("p", "", "No goal yet: name the next set to save towards."));
    }
    const goalForm = el("form", "inline");
    goalForm.append(
      field("Goal", input("name", "Fire Station", s.goal?.name ?? "")),
      field("Price", amount("price", "79.99", s.goal ? formatPence(s.goal.price).replace(/^£/, "") : "")),
      field("Share of banked profit", input("share", "75%", `${s.jarShare / 100}%`)),
      button(s.goal ? "Update goal" : "Set goal", "quiet", undefined, "submit"),
    );
    goalForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const data = new FormData(goalForm);
      const price = pounds(goalForm, "price");
      const share = Math.round(Number(String(data.get("share") ?? "").replace("%", "")) * 100);
      if (price === undefined || price === null) return;
      if (!Number.isFinite(share)) return toast("The share is a percentage");
      propose({ kind: "set-goal", goal: { name: String(data.get("name") ?? ""), price }, jarShare: share });
    });

    const list = el("div");
    if (sets.length === 0) list.append(el("p", "note", "No sets yet. Add the first one below."));
    for (const set of sets) {
      const row = pnl.sets.find((r) => r.setId === set.id);
      const item = el("div", "set");
      const top = el("div", "top");
      const name = el("div");
      name.append(
        el("strong", "", set.name),
        el("br"),
        el("small", "", `${set.setNumber} · ${set.theme || "No theme"} · bought ${set.bought}`),
      );
      top.append(name, el("span", `pill ${set.stage}`, STAGE_LABEL[set.stage]));
      const figures = el("div", "figures");
      const fig = (label: string, value: HTMLElement) => {
        const f = el("span", "", `${label} `);
        f.append(value);
        return f;
      };
      figures.append(fig("Cost", money(row?.cost)));
      if (set.stage === "sold")
        figures.append(fig("Sold", money(row?.salePrice)), fig("Banked", money(row?.bankedProfit, true)));
      else figures.append(fig("Value", money(set.value)), fig("Profit", money(row?.paperProfit, true)));
      if (set.stage !== "sold" && set.valuedOn) {
        figures.append(
          el("span", "", `${set.valueSource === "brickeconomy" ? "BrickEconomy" : "Valued"} ${set.valuedOn}`),
        );
      }
      item.append(top, figures);
      if (set.stage !== "sold") {
        const actions = el("div", "row");
        const stage = el("select");
        for (const option of ["unchecked", "missing", "complete", "listed"] as const) {
          const o = el("option", "", STAGE_LABEL[option]);
          o.value = option;
          o.selected = option === set.stage;
          stage.append(o);
        }
        stage.addEventListener("change", () => {
          propose({ kind: "set-stage", set: set.id, stage: stage.value as Exclude<Stage, "sold"> });
        });
        actions.append(
          stage,
          button(selling === set.id ? "Cancel" : "Sell", "quiet", () => {
            selling = selling === set.id ? undefined : set.id;
            render();
          }),
        );
        item.append(actions);
        if (selling === set.id) {
          const form = el("form", "inline");
          form.append(
            field("Sale price", amount("price", "0.00")),
            field("Date", input("date", "YYYY-MM-DD", today())),
            field("Fees", amount("fees", "0.00", "0")),
            field("Postage", amount("postage", "0.00", "0")),
            button("Record sale", "act", undefined, "submit"),
          );
          form.addEventListener("submit", (event) => {
            event.preventDefault();
            const price = pounds(form, "price");
            const fees = pounds(form, "fees");
            const postage = pounds(form, "postage");
            if (price == null || fees == null || postage == null) return;
            const date = String(new FormData(form).get("date") ?? "");
            if (propose({ kind: "sell", set: set.id, date, price, fees, postage })) selling = undefined;
          });
          item.append(form);
        }
      }
      list.append(item);
    }

    const add = el("form", "inline");
    add.append(
      field("Set number", input("number", "60009")),
      field("Theme", input("theme", "City")),
      field("Name", input("name", "Helicopter Arrest"), true),
      field("Price paid", amount("price", "24.99")),
      field("Value (optional)", amount("value", "40.00")),
      field("Bought", input("date", "YYYY-MM-DD", today())),
      button("Add set", "act", undefined, "submit"),
    );
    // Fill in the name and theme from the local catalogue (pnpm catalogue), when there is one.
    const numberInput = add.querySelector<HTMLInputElement>('input[name="number"]');
    numberInput?.addEventListener("change", () => {
      const raw = numberInput.value.trim();
      const known = catalogue[/-\d+$/.test(raw) ? raw : `${raw}-1`];
      if (known === undefined) return;
      for (const [name, value] of [
        ["name", known.name],
        ["theme", known.theme],
      ] as const) {
        const field = add.querySelector<HTMLInputElement>(`input[name="${name}"]`);
        if (field && field.value.trim() === "") field.value = value;
      }
    });
    add.addEventListener("submit", (event) => {
      event.preventDefault();
      const data = new FormData(add);
      const price = pounds(add, "price");
      const value = pounds(add, "value", true);
      if (price == null || value === undefined) return;
      propose({
        kind: "buy-set",
        date: String(data.get("date") ?? ""),
        price,
        set: {
          setNumber: String(data.get("number") ?? "").trim(),
          name: String(data.get("name") ?? ""),
          theme: String(data.get("theme") ?? ""),
          ...(value === null ? {} : { value }),
        },
      });
    });

    // A bundle: one price for several sets, split by each set's market value (core decides the split).
    const bundle = el("form", "inline");
    const lines = el("textarea");
    lines.name = "lines";
    lines.rows = 3;
    lines.placeholder = "One set a line: number, name, value\n60009, Helicopter Arrest, 45\n60052, Cargo Train, 190";
    bundle.append(
      field("Sets", lines, true),
      field("Bundle price", amount("price", "150.00")),
      field("Bought", input("date", "YYYY-MM-DD", today())),
      button("Add bundle", "act", undefined, "submit"),
    );
    bundle.addEventListener("submit", (event) => {
      event.preventDefault();
      const price = pounds(bundle, "price");
      if (price == null) return;
      const sets: { setNumber: string; name: string; theme: string; value: Pence }[] = [];
      for (const [i, row] of lines.value
        .split("\n")
        .map((r) => r.trim())
        .filter((r) => r !== "")
        .entries()) {
        const [number = "", name = "", valueText = ""] = row.split(",").map((c) => c.trim());
        const value = parsePounds(valueText);
        if (value === undefined || value < 0) return toast(`Line ${i + 1}: give a value in pounds after the name`);
        const known = catalogue[/-\d+$/.test(number) ? number : `${number}-1`];
        sets.push({ setNumber: number, name: name || known?.name || "", theme: known?.theme ?? "", value });
      }
      if (sets.length < 2) return toast("A bundle is two or more sets, one a line");
      propose({ kind: "buy-bundle", date: String(new FormData(bundle).get("date") ?? ""), price, sets });
    });

    const cashForm = el("form", "inline");
    cashForm.append(
      field("Money in", amount("amount", "100.00")),
      field("Date", input("date", "YYYY-MM-DD", today())),
      button("Add money", "quiet", undefined, "submit"),
    );
    cashForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const amount = pounds(cashForm, "amount");
      if (amount == null) return;
      propose({ kind: "add-money", date: String(new FormData(cashForm).get("date") ?? ""), amount });
    });

    drawer.replaceChildren(
      header,
      tiles,
      ...(unvalued ? [unvalued] : []),
      refresh,
      el("h2", "", "Goal jar"),
      jarBox,
      goalForm,
      el("h2", "", `Sets (${sets.length})`),
      list,
      el("h2", "", "Add a set"),
      add,
      el("h2", "", "Add a bundle"),
      bundle,
      el("h2", "", "Money"),
      cashForm,
    );
  };

  /**
   * Asks the dev server's BrickEconomy proxy (key on this machine only) to value the sets it
   * chooses within the day's budget, and records each value. Used sets are valued used.
   */
  const refreshValues = async (sets: readonly OwnedSet[]): Promise<void> => {
    const candidates = sets.map((s) => ({
      id: s.id,
      setNumber: s.setNumber,
      stage: s.stage,
      ...(s.valuedOn && s.valueSource === "brickeconomy" ? { valuedAt: Date.parse(s.valuedOn) } : {}),
    }));
    try {
      const response = await fetch("/local-api/brickeconomy/values", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidates }),
      });
      const result = (await response.json()) as {
        values?: { setNumber: string; newPence?: number; usedPence?: number }[];
        errors?: string[];
        error?: string;
      };
      let updated = 0;
      // One call per set number: the value goes to every copy of that set still held.
      for (const v of result.values ?? []) {
        const value = v.usedPence ?? v.newPence;
        if (value === undefined) continue;
        for (const copy of sets.filter((x) => x.setNumber === v.setNumber && x.stage !== "sold")) {
          const command = {
            kind: "set-value",
            set: copy.id,
            value: value as Pence,
            on: today(),
            source: "brickeconomy",
          } as const;
          if (propose(command)) updated++;
        }
      }
      const problems = [...(result.errors ?? []), ...(result.error ? [result.error] : [])];
      toast(problems.length > 0 ? `${updated} valued. ${problems[0]}` : `${updated} set(s) valued from BrickEconomy`);
    } catch (error) {
      toast(`Couldn't reach the BrickEconomy service: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const open = (): void => {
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
    isOpen: () => !drawer.hasAttribute("data-closed"),
  };
}
