import { describe, expect, it } from "vitest";
import {
  BrickEconomyError,
  type Budget,
  chooseSetsToValue,
  createBrickEconomyClient,
  type FetchLike,
  FRESH_BUDGET,
  parseSetValue,
  poundsToPence,
  spend,
  type ValueCandidate,
  withUsage,
} from "../src/index.ts";

describe("poundsToPence", () => {
  it("reads pounds as whole pence without float drift", () => {
    expect(poundsToPence(45.99)).toBe(4599);
    expect(poundsToPence("0.1")).toBe(10);
    expect(poundsToPence(0.07)).toBe(7);
    expect(poundsToPence("12.345")).toBe(1235);
    expect(poundsToPence("12.999")).toBe(1300);
    expect(poundsToPence("-3")).toBeUndefined();
    expect(poundsToPence("abc")).toBeUndefined();
    expect(poundsToPence(null)).toBeUndefined();
  });
});

describe("parseSetValue", () => {
  it("takes new and used values, from the top level or a data wrapper", () => {
    expect(parseSetValue("60009-1", { current_value_new: 45.5, current_value_used: "30" }, "GBP")).toEqual({
      setNumber: "60009-1",
      currency: "GBP",
      newPence: 4550,
      usedPence: 3000,
    });
    expect(parseSetValue("60009-1", { data: { current_value_new: "12.10" } }, "GBP").newPence).toBe(1210);
  });

  it("fails loudly, naming the fields it found, when it finds no value", () => {
    expect(() => parseSetValue("60009-1", { data: { name: "x", retail: 1 } }, "GBP")).toThrow(
      /no value field found.*the response has name, retail/,
    );
  });

  it("refuses values in a currency other than the one asked for", () => {
    expect(() => parseSetValue("60009-1", { data: { current_value_new: 40, currency: "USD" } }, "GBP")).toThrow(
      /asked for values in GBP, BrickEconomy answered in USD/,
    );
  });
});

describe("client", () => {
  it("asks for the set with the key, Accept and User-Agent headers", async () => {
    const calls: { url: string; headers: Readonly<Record<string, string>> }[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, headers: init.headers });
      return { status: 200, json: async () => ({ data: { current_value_new: 40 } }) };
    };
    const value = await createBrickEconomyClient({ apiKey: "k", fetch }).setValue("60009");
    expect(value.newPence).toBe(4000);
    expect(calls[0]?.url).toBe("https://www.brickeconomy.com/api/v1/set/60009-1?currency=GBP");
    expect(calls[0]?.headers).toMatchObject({ "x-apikey": "k", Accept: "application/json" });
    expect(calls[0]?.headers["User-Agent"]).toBeTruthy();
  });

  it("explains the limit, a refused key and other failures", async () => {
    for (const [status, message, body] of [
      [429, /daily limit/, { error: "QuotaExceededError" }],
      [429, /per-minute limit/, { error: "TooManyRequestsError" }],
      [400, /does not know set 1-1/, { error: "UnknownObject" }],
      [403, /refused the key/, {}],
      [500, /answered 500/, {}],
    ] as const) {
      const fetch: FetchLike = async () => ({ status, json: async () => body });
      const error = await createBrickEconomyClient({ apiKey: "k", fetch })
        .setValue("1")
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BrickEconomyError);
      expect(String(error)).toMatch(message);
    }
    expect(() =>
      createBrickEconomyClient({ apiKey: " ", fetch: async () => ({ status: 200, json: async () => ({}) }) }),
    ).toThrow();
  });
});

describe("chooseSetsToValue", () => {
  const now = Date.UTC(2026, 9, 27, 12);
  const sets: ValueCandidate[] = [
    { id: "s0", setNumber: "1-1", stage: "complete", valuedAt: now - 5 * 86_400_000 },
    { id: "s1", setNumber: "2-1", stage: "listed", valuedAt: now - 1000 },
    { id: "s2", setNumber: "3-1", stage: "unchecked" },
    { id: "s3", setNumber: "4-1", stage: "sold" },
    { id: "s4", setNumber: "1-1", stage: "missing" },
    { id: "s5", setNumber: "5-1", stage: "complete", valuedAt: now - 9 * 86_400_000 },
  ];

  it("values listed sets first, then never-valued, then oldest; never sold sets; one call per set number", () => {
    // s4 and s0 are copies of the same set: one call, made for the never-valued copy.
    expect(chooseSetsToValue(sets, FRESH_BUDGET, now).map((c) => c.id)).toEqual(["s1", "s2", "s4", "s5"]);
  });

  it("keeps within the day's limit (with a reserve) and the minute's", () => {
    const nearlyDone: Budget = { day: "2026-10-27", usedToday: 88, recent: [] };
    expect(chooseSetsToValue(sets, nearlyDone, now)).toHaveLength(2);
    const yesterday: Budget = { day: "2026-10-26", usedToday: 100, recent: [] };
    expect(chooseSetsToValue(sets, yesterday, now)).toHaveLength(4);
    const busyMinute = spend(FRESH_BUDGET, 29, now - 1000);
    expect(chooseSetsToValue(sets, busyMinute, now)).toHaveLength(1);
    expect(spend(busyMinute, 1, now)).toMatchObject({ day: "2026-10-27", usedToday: 30 });
  });
});

describe("usage", () => {
  const now = Date.UTC(2026, 9, 27, 12);

  it("reads BrickEconomy's count without spending a call", async () => {
    const urls: string[] = [];
    const fetch: FetchLike = async (url) => {
      urls.push(url);
      return { status: 200, json: async () => ({ data: { quota: 100, used_today: 37, remaining: 63 } }) };
    };
    expect(await createBrickEconomyClient({ apiKey: "k", fetch }).usage()).toEqual({ quota: 100, usedToday: 37 });
    expect(urls).toEqual(["https://www.brickeconomy.com/api/v1/usage"]);
  });

  it("takes the higher of our count and BrickEconomy's, and starts a new day afresh", () => {
    const ours: Budget = { day: "2026-10-27", usedToday: 12, recent: [] };
    expect(withUsage(ours, { quota: 100, usedToday: 40 }, now).usedToday).toBe(40);
    expect(withUsage(ours, { quota: 100, usedToday: 3 }, now).usedToday).toBe(12);
    const yesterday: Budget = { day: "2026-10-26", usedToday: 90, recent: [] };
    expect(withUsage(yesterday, { quota: 100, usedToday: 3 }, now)).toMatchObject({ day: "2026-10-27", usedToday: 3 });
  });
});
