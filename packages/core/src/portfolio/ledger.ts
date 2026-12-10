// The double-entry ledger. Every business action is one balanced journal entry, so totals cannot drift.

import { nonNegativePence, type Pence, pence, sumPence, ZERO } from "./money.ts";
import { type IsoDate, isIsoDate } from "./types.ts";

/**
 * capital     equity: money put in from outside (pocket money, a top-up)
 * cash        asset: money on hand
 * setsStock   asset: sets held, at cost (purchase price plus parts assigned to them)
 * partsStock  asset: parts bought and not yet assigned to a set, at cost
 * sales       income: sale prices of sets sold
 * costOfSales expense: the cost of sets sold, moved out of setsStock on sale
 * fees        expense: selling fees and postage
 */
export const ACCOUNTS = ["capital", "cash", "setsStock", "partsStock", "sales", "costOfSales", "fees"] as const;
export type Account = (typeof ACCOUNTS)[number];

export type EntryKind = "capital" | "purchase" | "bundlePurchase" | "partsOrder" | "assignParts" | "sale";

export interface JournalLine {
  readonly account: Account;
  readonly side: "debit" | "credit";
  /** Always positive; the side gives the direction. */
  readonly amount: Pence;
  /** The set this line is about, when it is about one. */
  readonly setId?: string;
}

export interface JournalEntry {
  readonly id: string;
  readonly date: IsoDate;
  readonly kind: EntryKind;
  readonly memo: string;
  /**
   * The sets a purchase, bundle or sale is about. Carried even when a set's line is 0p (and so left
   * out), so a free set is still bought and a 0p sale still sells. A sale names exactly one set.
   */
  readonly sets?: readonly string[];
  readonly lines: readonly JournalLine[];
}

export type Journal = readonly JournalEntry[];

/** Balances are debit-positive: debits minus credits. Income, equity and credit balances show negative. */
export type Balances = Readonly<Record<Account, Pence>>;

export function debit(account: Account, amount: Pence, setId?: string): JournalLine {
  return setId === undefined
    ? { account, side: "debit", amount: nonNegativePence(amount) }
    : { account, side: "debit", amount: nonNegativePence(amount), setId };
}

export function credit(account: Account, amount: Pence, setId?: string): JournalLine {
  return setId === undefined
    ? { account, side: "credit", amount: nonNegativePence(amount) }
    : { account, side: "credit", amount: nonNegativePence(amount), setId };
}

export function totalDebits(entry: JournalEntry): Pence {
  return sumPence(entry.lines.filter((l) => l.side === "debit").map((l) => l.amount));
}

export function totalCredits(entry: JournalEntry): Pence {
  return sumPence(entry.lines.filter((l) => l.side === "credit").map((l) => l.amount));
}

/** Sum of debits equals sum of credits. */
export function isBalanced(entry: JournalEntry): boolean {
  return totalDebits(entry) === totalCredits(entry);
}

/** Problems with one entry on its own; empty when it is well formed and balanced. */
export function entryErrors(entry: JournalEntry): string[] {
  const errors: string[] = [];
  if (entry.id === "") errors.push("entry has no id");
  if (!isIsoDate(entry.date)) errors.push(`entry ${entry.id}: date ${entry.date} is not YYYY-MM-DD`);
  for (const line of entry.lines) {
    if (!(ACCOUNTS as readonly string[]).includes(line.account)) {
      errors.push(`entry ${entry.id}: unknown account ${line.account}`);
    }
    if (!Number.isSafeInteger(line.amount) || line.amount <= 0) {
      errors.push(`entry ${entry.id}: line amount must be a positive whole number of pence, got ${line.amount}`);
    }
  }
  if (errors.length === 0 && !isBalanced(entry)) {
    errors.push(`entry ${entry.id}: debits ${totalDebits(entry)} do not equal credits ${totalCredits(entry)}`);
  }
  return errors;
}

/** The set IDs a journal has sold. */
export function soldSets(journal: Journal): Set<string> {
  const sold = new Set<string>();
  for (const e of journal) if (e.kind === "sale") for (const id of e.sets ?? []) sold.add(id);
  return sold;
}

/**
 * Appends an entry, or throws with the reasons it is rejected: unbalanced or malformed, a duplicate
 * entry ID, a set sold twice, or cost added to a set already sold.
 */
export function postEntry(journal: Journal, entry: JournalEntry): Journal {
  const errors = entryErrors(entry);
  if (journal.some((e) => e.id === entry.id)) errors.push(`entry ${entry.id}: duplicate entry id`);
  const sold = soldSets(journal);
  if (entry.kind === "sale") {
    const sets = entry.sets ?? [];
    if (sets.length !== 1) errors.push(`entry ${entry.id}: a sale names exactly one set`);
    for (const id of sets) if (sold.has(id)) errors.push(`entry ${entry.id}: set ${id} is already sold`);
  }
  for (const l of entry.lines) {
    if (l.setId !== undefined && sold.has(l.setId) && l.account === "setsStock" && l.side === "debit") {
      errors.push(`entry ${entry.id}: set ${l.setId} is already sold`);
    }
  }
  if (errors.length > 0) throw new Error(errors.join("; "));
  return [...journal, entry];
}

/** Debit-positive balance of every account. They always sum to zero. */
export function balances(journal: Journal): Balances {
  const totals: Record<Account, Pence> = {
    capital: ZERO,
    cash: ZERO,
    setsStock: ZERO,
    partsStock: ZERO,
    sales: ZERO,
    costOfSales: ZERO,
    fees: ZERO,
  };
  for (const e of journal) {
    for (const l of e.lines) {
      totals[l.account] = pence(totals[l.account] + (l.side === "debit" ? l.amount : -l.amount));
    }
  }
  return totals;
}

/** Debit-positive balance of one account restricted to lines about one set. */
export function setBalance(journal: Journal, account: Account, setId: string, kinds?: readonly EntryKind[]): Pence {
  let total = 0;
  for (const e of journal) {
    if (kinds !== undefined && !kinds.includes(e.kind)) continue;
    for (const l of e.lines) {
      if (l.account === account && l.setId === setId)
        total = pence(total + (l.side === "debit" ? l.amount : -l.amount));
    }
  }
  return pence(total);
}
