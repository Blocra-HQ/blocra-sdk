import { afterEach, describe, expect, it, vi } from "vitest";
import { BlocRA, BlocRAError, backoffMs, type EventPayload } from "../src/index";

type Call = { url: string; method: string; headers: Record<string, string>; body: any };

/** A fake API: answers come from `respond` in order; calls are recorded. */
function fakeApi(respond: (call: Call, n: number) => Response | Promise<Response> | Error) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const call: Call = {
      url,
      method: init.method ?? "GET",
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    };
    calls.push(call);
    const r = await respond(call, calls.length);
    if (r instanceof Error) throw r;
    return r;
  });
  return { calls, fetch: fetch as unknown as typeof globalThis.fetch };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** Accepts every event and reports duplicates by idempotency key, like the real API. */
function idempotentServer() {
  const seen = new Set<string>();
  return fakeApi((call) => {
    if (call.url.endsWith("/api/v1/events")) {
      let accepted = 0;
      let duplicates = 0;
      for (const e of call.body.events as EventPayload[]) {
        if (seen.has(e.idempotency_key)) duplicates++;
        else (seen.add(e.idempotency_key), accepted++);
      }
      return json(200, { success: true, accepted, duplicates, rejected: [] });
    }
    return json(404, { success: false, message: "Not found" });
  });
}

const base = { apiKey: "blc_sk_TESTKEY", baseUrl: "https://api.example.test", flushIntervalMs: 0, retryBaseMs: 1 };

afterEach(() => vi.useRealTimers());

describe("constructor", () => {
  it("needs a project key", () => {
    expect(() => new BlocRA({ apiKey: "sk-live-123" })).toThrow(BlocRAError);
  });
  it("defaults to the hosted API and normalises baseUrl", () => {
    expect(new BlocRA({ apiKey: "blc_pk_x", fetch: (() => 0) as any }).baseUrl).toBe("https://blocra-backend.onrender.com");
    expect(new BlocRA({ apiKey: "blc_pk_x", baseUrl: "http://localhost:5104/api/", fetch: (() => 0) as any }).baseUrl).toBe("http://localhost:5104");
  });
});

describe("track() and flush()", () => {
  it("sends the API's event shape with the key as a bearer token", async () => {
    const api = idempotentServer();
    const b = new BlocRA({ ...base, fetch: api.fetch });
    const key = b.track("payment_settled", {
      account: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
      txHash: "abc123",
      amount: 12.5,
      asset: "USDC",
      occurredAt: "2026-12-01T10:00:00Z",
      plan: "pro",
    });
    const r = await b.flush();
    expect(r).toEqual({ accepted: 1, duplicates: 0, rejected: [] });
    expect(api.calls[0].url).toBe("https://api.example.test/api/v1/events");
    expect(api.calls[0].headers.authorization).toBe("Bearer blc_sk_TESTKEY");
    expect(api.calls[0].body.events[0]).toEqual({
      name: "payment_settled",
      idempotency_key: key,
      occurred_at: 1796119200,
      account: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
      tx_hash: "abc123",
      amount: "12.5",
      asset: "USDC",
      properties: { plan: "pro" },
    });
  });

  it("batches by batchSize and keeps order", async () => {
    const api = idempotentServer();
    const b = new BlocRA({ ...base, fetch: api.fetch, batchSize: 3 });
    for (let i = 0; i < 7; i++) b.track("e", { i }, { idempotencyKey: `k${i}` });
    const r = await b.flush();
    expect(r.accepted).toBe(7);
    expect(api.calls.map((c) => c.body.events.length)).toEqual([3, 3, 1]);
    expect(api.calls.flatMap((c) => c.body.events.map((e: EventPayload) => e.idempotency_key))).toEqual(["k0", "k1", "k2", "k3", "k4", "k5", "k6"]);
    expect(b.pending).toBe(0);
  });

  it("caps batchSize at the API's 500", async () => {
    const api = idempotentServer();
    const b = new BlocRA({ ...base, fetch: api.fetch, batchSize: 10_000 });
    for (let i = 0; i < 501; i++) b.track("e");
    await b.flush();
    expect(api.calls.map((c) => c.body.events.length)).toEqual([500, 1]);
  });

  it("sends a partial batch after flushIntervalMs", async () => {
    vi.useFakeTimers();
    const api = idempotentServer();
    const b = new BlocRA({ ...base, fetch: api.fetch, flushIntervalMs: 2000 });
    b.track("e");
    await vi.advanceTimersByTimeAsync(1999);
    expect(api.calls.length).toBe(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(api.calls.length).toBe(1);
  });

  it("gives every event a unique idempotency key, and resending one is a duplicate", async () => {
    const api = idempotentServer();
    const b = new BlocRA({ ...base, fetch: api.fetch });
    const k1 = b.track("e");
    const k2 = b.track("e");
    expect(k1).not.toBe(k2);
    expect(k1).toMatch(/^[0-9a-f-]{36}$/);
    b.track("e", {}, { idempotencyKey: k1 });
    expect(await b.flush()).toEqual({ accepted: 2, duplicates: 1, rejected: [] });
  });

  it("retries 503 and network errors with the same idempotency keys", async () => {
    const answers = [new Error("ECONNRESET"), json(503, {}), json(200, { accepted: 2, duplicates: 0, rejected: [] })];
    const api = fakeApi(() => answers.shift()!);
    const b = new BlocRA({ ...base, fetch: api.fetch });
    b.track("a", {}, { idempotencyKey: "ka" });
    b.track("b", {}, { idempotencyKey: "kb" });
    expect((await b.flush()).accepted).toBe(2);
    expect(api.calls.length).toBe(3);
    for (const c of api.calls) expect(c.body.events.map((e: EventPayload) => e.idempotency_key)).toEqual(["ka", "kb"]);
  });

  it("honours Retry-After on 429", async () => {
    vi.useFakeTimers();
    const answers = [json(429, {}, { "retry-after": "3" }), json(200, { accepted: 1, duplicates: 0, rejected: [] })];
    const api = fakeApi(() => answers.shift()!);
    const b = new BlocRA({ ...base, fetch: api.fetch });
    b.track("e");
    const p = b.flush();
    await vi.advanceTimersByTimeAsync(2900);
    expect(api.calls.length).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    expect((await p).accepted).toBe(1);
  });

  it("keeps events queued when the API stays down, and sends them later", async () => {
    let down = true;
    const errors: BlocRAError[] = [];
    const api = fakeApi((call) => (down ? json(503, { message: "Service unavailable" }) : json(200, { accepted: call.body.events.length, duplicates: 0, rejected: [] })));
    const b = new BlocRA({ ...base, fetch: api.fetch, maxRetries: 2, onError: (e) => errors.push(e) });
    b.track("e", {}, { idempotencyKey: "k1" });
    await expect(b.flush()).rejects.toMatchObject({ status: 503 });
    expect(api.calls.length).toBe(3);
    expect(b.pending).toBe(1);
    expect(errors.length).toBe(1);
    down = false;
    expect((await b.flush()).accepted).toBe(1);
    expect(api.calls.at(-1)!.body.events[0].idempotency_key).toBe("k1");
  });

  it("does not retry or requeue a 400 or 401", async () => {
    for (const status of [400, 401]) {
      const api = fakeApi(() => json(status, { success: false, message: "Invalid API key" }));
      const b = new BlocRA({ ...base, fetch: api.fetch });
      b.track("e");
      await expect(b.flush()).rejects.toThrow(/Invalid API key/);
      expect(api.calls.length).toBe(1);
      expect(b.pending).toBe(0);
    }
  });

  it("maps per-event rejections to their idempotency keys", async () => {
    const api = fakeApi(() => json(200, { accepted: 1, duplicates: 0, rejected: [{ index: 1, message: "name is required" }] }));
    const b = new BlocRA({ ...base, fetch: api.fetch });
    b.track("ok", {}, { idempotencyKey: "a" });
    b.track("bad", {}, { idempotencyKey: "b" });
    expect((await b.flush()).rejected).toEqual([{ index: 1, message: "name is required", idempotency_key: "b" }]);
  });

  it("concurrent flushes send each event once", async () => {
    const api = idempotentServer();
    const b = new BlocRA({ ...base, fetch: api.fetch, batchSize: 2 });
    for (let i = 0; i < 5; i++) b.track("e");
    const [r1, r2] = await Promise.all([b.flush(), b.flush()]);
    // Both wait for the same send and report it.
    expect(r1).toEqual(r2);
    expect(r1.accepted).toBe(5);
    expect(b.pending).toBe(0);
    expect(api.calls.reduce((n, c) => n + c.body.events.length, 0)).toBe(5);
  });

  it("drops the oldest events past maxQueue", async () => {
    const errors: string[] = [];
    const api = idempotentServer();
    const b = new BlocRA({ ...base, fetch: api.fetch, batchSize: 500, maxQueue: 3, onError: (e) => errors.push(e.message) });
    for (let i = 0; i < 5; i++) b.track("e", {}, { idempotencyKey: `k${i}` });
    expect(b.pending).toBe(3);
    expect(errors.length).toBe(2);
    await b.flush();
    expect(api.calls[0].body.events.map((e: EventPayload) => e.idempotency_key)).toEqual(["k2", "k3", "k4"]);
  });

  it("track() rejects an empty name and a bad date", () => {
    const b = new BlocRA({ ...base, fetch: idempotentServer().fetch });
    expect(() => b.track(" ")).toThrow(/event name/);
    expect(() => b.track("e", { occurredAt: "not a date" })).toThrow(/not a date/);
  });
});

describe("metrics, project and reports", () => {
  it("builds the metrics query", async () => {
    const api = fakeApi(() => json(200, { success: true, total: 0, by_name: [], by_day: [], amounts: [], recipes: [] }));
    const b = new BlocRA({ ...base, fetch: api.fetch });
    await b.metrics({ from: new Date("2026-12-01T00:00:00Z"), to: "2026-12-23", name: "signup" });
    expect(api.calls[0].url).toBe("https://api.example.test/api/v1/metrics?from=2026-12-01&to=2026-12-23&name=signup");
    expect(api.calls[0].method).toBe("GET");
  });

  it("reports.list/get/create hit the v1 routes", async () => {
    const api = fakeApi((c) =>
      c.method === "GET" && c.url.endsWith("/reports") ? json(200, { reports: [{ id: 1 }] }) : json(200, { report: { id: 7, period: "2026-Q4" } }),
    );
    const b = new BlocRA({ ...base, fetch: api.fetch });
    expect(await b.reports.list()).toEqual([{ id: 1 }]);
    expect(await b.reports.get(7)).toEqual({ id: 7, period: "2026-Q4" });
    await b.reports.create({ period: "2026-Q4" });
    expect(api.calls.map((c) => `${c.method} ${c.url.replace("https://api.example.test", "")}`)).toEqual([
      "GET /api/v1/reports",
      "GET /api/v1/reports/7",
      "POST /api/v1/reports",
    ]);
    expect(api.calls[2].body).toEqual({ period: "2026-Q4" });
  });

  it("times out a hung request", async () => {
    const api = fakeApi((c, n) => new Promise<Response>(() => undefined));
    const hung = vi.fn((url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })))),
    );
    void api;
    const b = new BlocRA({ ...base, fetch: hung as any, timeoutMs: 20, maxRetries: 1 });
    await expect(b.metrics()).rejects.toThrow(/timed out after 20 ms/);
    expect(hung).toHaveBeenCalledTimes(2);
  });
});

describe("backoffMs", () => {
  it("grows exponentially with jitter and a 30 s cap", () => {
    for (let a = 0; a < 12; a++) {
      const cap = Math.min(300 * 2 ** a, 30_000);
      const d = backoffMs(a, 300);
      expect(d).toBeGreaterThanOrEqual(cap / 2);
      expect(d).toBeLessThanOrEqual(cap);
    }
    expect(backoffMs(0, 300, "5")).toBe(5000);
  });
});
