// End-to-end against a running BlocRA backend (W1's /api/v1 routes):
//
//   BLOCRA_IT_URL=http://127.0.0.1:5104 BLOCRA_IT_KEY=blc_sk_... npm run test:it
//
// Skipped when those are not set. Uses its own unique event names, so it is
// safe to run against a dev database more than once.
import { describe, expect, it } from "vitest";
import { BlocRA, BlocRAError, randomId } from "../src/index";

const url = process.env.BLOCRA_IT_URL;
const key = process.env.BLOCRA_IT_KEY;

describe.skipIf(!url || !key)("integration: a live BlocRA backend", () => {
  const client = () => new BlocRA({ apiKey: key!, baseUrl: url, flushIntervalMs: 0, retryBaseMs: 50, maxRetries: 2 });
  const name = `sdk_it_${randomId().slice(0, 8)}`;

  it("accepts a batch, and resending the same keys counts duplicates", async () => {
    const b = client();
    const keys = Array.from({ length: 120 }, () => randomId());
    for (const k of keys) b.track(name, { amount: "1.5", asset: "XLM", source: "sdk-it" }, { idempotencyKey: k });
    const first = await b.flush();
    expect(first.accepted).toBe(120);
    expect(first.rejected).toEqual([]);
    for (const k of keys.slice(0, 10)) b.track(name, {}, { idempotencyKey: k });
    const again = await b.flush();
    expect(again).toMatchObject({ accepted: 0, duplicates: 10 });
  });

  it("metrics count the events", async () => {
    const m = await client().metrics({ name });
    const row = m.events.find((e) => e.name === name);
    expect(row?.count).toBe(120);
  });

  it("the project endpoint answers for this key", async () => {
    const p = await client().project();
    expect(p.id).toBeTruthy();
  });

  it("a wrong key is refused with 401 and not retried", async () => {
    const b = new BlocRA({ apiKey: "blc_sk_" + "A".repeat(40), baseUrl: url, flushIntervalMs: 0 });
    b.track(name);
    const err = await b.flush().catch((e) => e);
    expect(err).toBeInstanceOf(BlocRAError);
    expect(err.status).toBe(401);
    expect(b.pending).toBe(0);
  });
});
