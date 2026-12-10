// Treasurer mode: the money model. Integer pence, a double-entry ledger, P&L and the goal jar.

export {
  type Allocation,
  assignPartsEntry,
  assignPartsOrderEntry,
  bundlePurchaseEntry,
  capitalEntry,
  costOfSet,
  partsOrderEntry,
  purchaseEntry,
  saleEntry,
  splitBundle,
  splitPartsOrder,
} from "./entries.ts";
export { type Goal, goalJar, type Jar, type JarInput } from "./jar.ts";
export {
  ACCOUNTS,
  type Account,
  type Balances,
  balances,
  credit,
  debit,
  type EntryKind,
  entryErrors,
  isBalanced,
  type Journal,
  type JournalEntry,
  type JournalLine,
  postEntry,
  setBalance,
  soldSets,
  totalCredits,
  totalDebits,
} from "./ledger.ts";
export {
  EMPTY_TREASURY,
  type SetDetails,
  type TreasuryCommand,
  type TreasuryEvent,
  type TreasuryState,
  treasuryModel,
} from "./model.ts";
export {
  addPence,
  formatPence,
  isPence,
  negatePence,
  nonNegativePence,
  type Pence,
  parsePounds,
  pence,
  subPence,
  sumPence,
  ZERO,
} from "./money.ts";
export { bankedProfitFromBalances, type PortfolioPnl, profitAndLoss, reconcile, type SetPnl } from "./pnl.ts";
export { splitByWeights } from "./split.ts";
export { type IsoDate, isIsoDate, type OwnedSet, type SetSale, STAGES, type Stage } from "./types.ts";
