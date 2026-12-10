// BrickEconomy: set values, bring your own key. Premium only; 100 requests
// a day (reset 00:00 UTC) and about 30 a minute. The API is the only allowed automated access: no
// scraping, and values are never shared or cached beyond the user's machine.
//
// From BrickEconomy's API reference (read 2026-10-27): base https://www.brickeconomy.com/api/v1/,
// header x-apikey on every request, plus Accept and User-Agent (without them the server answers
// with an authentication error). A set is GET set/<number>?currency=GBP and answers
// { data: { current_value_new, current_value_used, currency, ... } }; a value is left out when
// unknown. An unsupported currency is not an error: the values come back in USD, so the response's
// currency is checked. Errors answer { error: <code> }: 400 UnknownObject for an unknown set, 429
// QuotaExceededError (the day) or TooManyRequestsError (the minute).

/** The little of fetch this needs, so the module stays free of DOM and Node types. */
export type FetchLike = (
  url: string,
  init: { readonly headers: Readonly<Record<string, string>> },
) => Promise<{ readonly status: number; json(): Promise<unknown> }>;

export const BRICKECONOMY_BASE = "https://www.brickeconomy.com/api/v1/";
export const DAILY_LIMIT = 100;
export const PER_MINUTE_LIMIT = 30;

export interface SetValue {
  readonly setNumber: string;
  /** Pence, new and sealed, if given. */
  readonly newPence?: number;
  /** Pence, used, if given. */
  readonly usedPence?: number;
  readonly currency: string;
}

export class BrickEconomyError extends Error {
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

const NEW_KEYS = ["current_value_new", "value_new", "new_value", "current_value"] as const;
const USED_KEYS = ["current_value_used", "value_used", "used_value"] as const;

/** Whole pence from a money value given in pounds (number or numeric string), without float drift. */
export function poundsToPence(value: unknown): number | undefined {
  const text = typeof value === "number" ? value.toFixed(6) : typeof value === "string" ? value.trim() : undefined;
  if (text === undefined) return undefined;
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (m === null) return undefined;
  const pence = Number(m[1]) * 100 + Number(`${m[2] ?? ""}00`.slice(0, 2));
  // Round half up on the third decimal, as money is quoted to the penny.
  const third = Number((m[2] ?? "").charAt(2) || "0");
  return Number.isSafeInteger(pence) ? pence + (third >= 5 ? 1 : 0) : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** A set's values from a set response. The body may wrap the set in `data`. */
export function parseSetValue(setNumber: string, body: unknown, currency: string): SetValue {
  const top = record(body);
  const set = record(top?.["data"]) ?? top;
  if (set === undefined) throw new BrickEconomyError(`set ${setNumber}: the response is not an object`);
  const answered = set["currency"];
  if (typeof answered === "string" && answered !== currency) {
    throw new BrickEconomyError(
      `set ${setNumber}: asked for values in ${currency}, BrickEconomy answered in ${answered}`,
    );
  }
  const first = (keys: readonly string[]): number | undefined => {
    for (const key of keys) {
      const pence = poundsToPence(set[key]);
      if (pence !== undefined) return pence;
    }
    return undefined;
  };
  const newPence = first(NEW_KEYS);
  const usedPence = first(USED_KEYS);
  if (newPence === undefined && usedPence === undefined) {
    throw new BrickEconomyError(
      `set ${setNumber}: no value field found. Looked for ${[...NEW_KEYS, ...USED_KEYS].join(", ")}; ` +
        `the response has ${Object.keys(set).sort().join(", ") || "no fields"}. Update parseSetValue.`,
    );
  }
  return {
    setNumber,
    currency,
    ...(newPence === undefined ? {} : { newPence }),
    ...(usedPence === undefined ? {} : { usedPence }),
  };
}

/** Today's count as BrickEconomy keeps it. Asking costs nothing against the quota. */
export interface Usage {
  readonly quota: number;
  readonly usedToday: number;
}

export function parseUsage(body: unknown): Usage {
  const data = record(record(body)?.["data"]);
  const quota = data?.["quota"];
  const used = data?.["used_today"];
  if (typeof quota !== "number" || typeof used !== "number") {
    throw new BrickEconomyError("the usage response has no quota and used_today");
  }
  return { quota, usedToday: used };
}

export interface BrickEconomyClient {
  setValue(setNumber: string): Promise<SetValue>;
  usage(): Promise<Usage>;
}

export function createBrickEconomyClient(options: {
  readonly apiKey: string;
  readonly fetch: FetchLike;
  readonly currency?: string;
  readonly userAgent?: string;
}): BrickEconomyClient {
  if (options.apiKey.trim() === "") throw new BrickEconomyError("no BrickEconomy API key");
  const currency = options.currency ?? "GBP";
  const headers = {
    "x-apikey": options.apiKey,
    Accept: "application/json",
    "User-Agent": options.userAgent ?? "Brickleton (personal collection tracker)",
  };
  return {
    async usage() {
      const response = await options.fetch(`${BRICKECONOMY_BASE}usage`, { headers });
      if (response.status === 401 || response.status === 403) {
        throw new BrickEconomyError("BrickEconomy refused the key", response.status);
      }
      if (response.status < 200 || response.status >= 300) {
        throw new BrickEconomyError(`BrickEconomy answered ${response.status} for usage`, response.status);
      }
      return parseUsage(await response.json());
    },
    async setValue(setNumber) {
      const number = /-\d+$/.test(setNumber) ? setNumber : `${setNumber}-1`;
      const url = `${BRICKECONOMY_BASE}set/${encodeURIComponent(number)}?currency=${encodeURIComponent(currency)}`;
      const response = await options.fetch(url, { headers });
      if (response.status >= 200 && response.status < 300) {
        return parseSetValue(number, await response.json(), currency);
      }
      const code = await response.json().then(
        (body) => record(body)?.["error"],
        () => undefined,
      );
      if (response.status === 429) {
        throw new BrickEconomyError(
          code === "TooManyRequestsError"
            ? "BrickEconomy's per-minute limit is reached; try again in a minute"
            : "BrickEconomy's daily limit is used up",
          429,
        );
      }
      if (response.status === 401 || response.status === 403) {
        throw new BrickEconomyError("BrickEconomy refused the key", response.status);
      }
      if (code === "UnknownObject")
        throw new BrickEconomyError(`BrickEconomy does not know set ${number}`, response.status);
      throw new BrickEconomyError(
        `BrickEconomy answered ${response.status}${typeof code === "string" ? ` (${code})` : ""} for ${number}`,
        response.status,
      );
    },
  };
}

/** What has been spent of the limits. Kept by the caller (with the save), never global. */
export interface Budget {
  /** UTC day "YYYY-MM-DD" the count is for. */
  readonly day: string;
  readonly usedToday: number;
  /** Times (ms) of the requests in the last minute. */
  readonly recent: readonly number[];
}

export const FRESH_BUDGET: Budget = { day: "", usedToday: 0, recent: [] };

/** A set the scheduler may value. */
export interface ValueCandidate {
  readonly id: string;
  readonly setNumber: string;
  readonly stage: "unchecked" | "missing" | "complete" | "listed" | "sold";
  /** When it was last valued (ms), if ever. */
  readonly valuedAt?: number;
}

/**
 * Which sets to value now, most useful first: sets about to be sold (listed), then sets never
 * valued, then the oldest values. Sold sets are never valued (they are worth 0 in the portfolio).
 * Stays within the day's and the minute's limits, leaving `reserve` calls of the day unspent.
 */
export function chooseSetsToValue(
  candidates: readonly ValueCandidate[],
  budget: Budget,
  nowMs: number,
  reserve = 10,
): ValueCandidate[] {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const usedToday = budget.day === day ? budget.usedToday : 0;
  const lastMinute = budget.recent.filter((t) => nowMs - t < 60_000).length;
  const room = Math.max(0, Math.min(DAILY_LIMIT - reserve - usedToday, PER_MINUTE_LIMIT - lastMinute));
  const rank = (c: ValueCandidate): number => (c.stage === "listed" ? 0 : c.valuedAt === undefined ? 1 : 2);
  // One call per set number, even when several copies are held.
  const seen = new Set<string>();
  return candidates
    .filter((c) => c.stage !== "sold")
    .sort((a, b) => rank(a) - rank(b) || (a.valuedAt ?? 0) - (b.valuedAt ?? 0) || a.id.localeCompare(b.id))
    .filter((c) => {
      if (seen.has(c.setNumber)) return false;
      seen.add(c.setNumber);
      return true;
    })
    .slice(0, room);
}

/** The budget with today's count raised to BrickEconomy's own, if it has counted more. */
export function withUsage(budget: Budget, usage: Usage, nowMs: number): Budget {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const usedToday = budget.day === day ? budget.usedToday : 0;
  return { ...budget, day, usedToday: Math.max(usedToday, usage.usedToday) };
}

/** The budget after `calls` more requests at `nowMs`. */
export function spend(budget: Budget, calls: number, nowMs: number): Budget {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  return {
    day,
    usedToday: (budget.day === day ? budget.usedToday : 0) + calls,
    recent: [...budget.recent.filter((t) => nowMs - t < 60_000), ...new Array<number>(calls).fill(nowMs)],
  };
}
