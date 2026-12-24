// The BlocRA API client: app events, metrics, reports and verification.
//
// Runs anywhere with `fetch` (Node 18+, Deno, Bun, Cloudflare Workers,
// Vercel Edge, browsers). Use a secret key (blc_sk_...) on servers only;
// publishable keys (blc_pk_...) are read-only and safe in a browser.
import { verifyReport, type VerifyOptions } from "./verifyReport.js";
import type { VerifyResult } from "./verify.js";
import type { SignedEnvelope } from "./types.js";

export const DEFAULT_BASE_URL = "https://blocra-backend.onrender.com";

export interface BlocRAOptions {
  /** A project API key: blc_sk_... (server) or blc_pk_... (read-only). */
  apiKey: string;
  /** BlocRA API origin, without /api. Default: the hosted BlocRA API. */
  baseUrl?: string;
  /** A fetch implementation (defaults to globalThis.fetch). */
  fetch?: typeof fetch;
  /** Events per request, 1 to 500. Default 50. */
  batchSize?: number;
  /** How long track() waits before sending a partial batch, in ms. 0 sends only on flush(). Default 2000. */
  flushIntervalMs?: number;
  /** Retries for network errors, 408, 429 and 5xx. Default 5. */
  maxRetries?: number;
  /** First retry delay in ms; doubles each time, with jitter, capped at 30 s. Default 300. */
  retryBaseMs?: number;
  /** Per-request timeout in ms. Default 10 000. */
  timeoutMs?: number;
  /** Most events kept in memory while the API is unreachable; the oldest are dropped. Default 10 000. */
  maxQueue?: number;
  /** Called with errors from background sends (track() never throws). */
  onError?: (error: BlocRAError) => void;
}

/** Fields BlocRA uses to match an event with on-chain activity. */
export interface TrackFields {
  /** Stellar account (G...) involved. */
  account?: string;
  /** Stellar transaction hash that settled it. */
  txHash?: string;
  /** Amount as a decimal string or number. */
  amount?: string | number;
  /** XLM, USDC or CODE:ISSUER. */
  asset?: string;
  /** When it happened: a Date, unix seconds or an ISO string. Default: now. */
  occurredAt?: Date | number | string;
}

export type TrackProperties = TrackFields & Record<string, unknown>;

export interface TrackOptions {
  /** Unique per real-world event; resending the same key is a no-op on the server. Default: a random UUID. */
  idempotencyKey?: string;
}

/** One event as the API receives it (POST /api/v1/events). */
export interface EventPayload {
  name: string;
  idempotency_key: string;
  occurred_at: number;
  account?: string;
  tx_hash?: string;
  amount?: string;
  asset?: string;
  properties: Record<string, unknown>;
}

export interface FlushResult {
  accepted: number;
  duplicates: number;
  rejected: { index: number; message: string; idempotency_key?: string }[];
}

export interface MetricsQuery {
  /** Start, as a Date, unix seconds or YYYY-MM-DD. */
  from?: Date | number | string;
  to?: Date | number | string;
  /** Only this event name. */
  name?: string;
}

/** GET /api/v1/metrics over [from, to) (unix seconds). */
export interface Metrics {
  project_id: number;
  from: number;
  to: number;
  name: string | null;
  /** All events in the range. */
  total: number;
  /** Counts by event name, largest first. */
  by_name: { name: string; count: number }[];
  /** Counts by UTC day (YYYY-MM-DD) and name. */
  by_day: { day: string; name: string; count: number }[];
  /** Amount sums by asset, over events that carry both. */
  amounts: { asset: string; sum: number; count: number }[];
  /** The project's saved metric recipes (values come from the recipe routes). */
  recipes: { id: number; name: string; category: string | null; kind: string }[];
}

export interface ProjectSummary {
  id: number;
  name: string;
  description: string | null;
  logo_url: string | null;
  github_repo: string | null;
}

/** GET /api/v1/project: the key's project, its public sources and the key itself. */
export interface ProjectInfo {
  project: ProjectSummary;
  sources: { id: number; kind: string; name: string; config: unknown; verified: boolean; verified_at: number | null }[];
  key: { id: number; kind: "secret" | "publishable"; scopes: string[] };
}

export interface ReportSummary {
  id: string | number;
  title?: string;
  period?: string;
  created_at?: string | number;
  [key: string]: unknown;
}

export interface CreateReportInput {
  /** quarter (2026-Q3), month (2026-11), year (2026) or a custom range. */
  period?: string;
  from?: string;
  to?: string;
  [key: string]: unknown;
}

export class BlocRAError extends Error {
  readonly status: number | null;
  readonly body: unknown;
  constructor(message: string, status: number | null = null, body: unknown = null) {
    super(message);
    this.name = "BlocRAError";
    this.status = status;
    this.body = body;
  }
}

const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

export function randomId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function unixSeconds(v: Date | number | string | undefined): number {
  if (v === undefined) return Math.floor(Date.now() / 1000);
  if (v instanceof Date) return Math.floor(v.getTime() / 1000);
  if (typeof v === "number") return Math.floor(v > 1e12 ? v / 1000 : v);
  const t = Date.parse(v);
  if (Number.isNaN(t)) throw new BlocRAError(`occurredAt "${v}" is not a date`);
  return Math.floor(t / 1000);
}

function queryValue(v: Date | number | string): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The delay before retry `attempt` (0-based): exponential with full jitter, capped at 30 s. */
export function backoffMs(attempt: number, baseMs: number, retryAfter?: string | null): number {
  if (retryAfter) {
    const s = Number(retryAfter);
    if (Number.isFinite(s) && s >= 0) return Math.min(s * 1000, 60_000);
    const at = Date.parse(retryAfter);
    if (!Number.isNaN(at)) return Math.max(0, Math.min(at - Date.now(), 60_000));
  }
  const cap = Math.min(baseMs * 2 ** attempt, 30_000);
  return Math.round(cap / 2 + Math.random() * (cap / 2));
}

export class BlocRA {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly batchSize: number;
  private readonly flushIntervalMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseMs: number;
  private readonly timeoutMs: number;
  private readonly maxQueue: number;
  private readonly onError?: (error: BlocRAError) => void;
  private queue: EventPayload[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sending: Promise<FlushResult> | null = null;

  /** Reports: list, read and create (scopes reports:read / reports:write). */
  readonly reports: {
    list: () => Promise<ReportSummary[]>;
    get: (id: string | number) => Promise<Record<string, unknown>>;
    create: (input: CreateReportInput) => Promise<Record<string, unknown>>;
  };

  constructor(options: BlocRAOptions) {
    if (!options || typeof options.apiKey !== "string" || !/^blc_(sk|pk)_/.test(options.apiKey)) {
      throw new BlocRAError("apiKey must be a BlocRA project key (blc_sk_... or blc_pk_...)");
    }
    const f = options.fetch ?? (globalThis.fetch as typeof fetch | undefined);
    if (!f) throw new BlocRAError("No fetch implementation: pass options.fetch on this runtime");
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "").replace(/\/api$/, "");
    this.fetchImpl = f;
    this.batchSize = Math.min(500, Math.max(1, Math.floor(options.batchSize ?? 50)));
    this.flushIntervalMs = Math.max(0, options.flushIntervalMs ?? 2000);
    this.maxRetries = Math.max(0, options.maxRetries ?? 5);
    this.retryBaseMs = Math.max(1, options.retryBaseMs ?? 300);
    this.timeoutMs = Math.max(1, options.timeoutMs ?? 10_000);
    this.maxQueue = Math.max(1, options.maxQueue ?? 10_000);
    this.onError = options.onError;
    this.reports = {
      list: async () => {
        const body = await this.request<{ reports?: ReportSummary[] }>("GET", "/api/v1/reports");
        return body.reports ?? [];
      },
      get: async (id) => {
        const body = await this.request<{ report?: Record<string, unknown> }>("GET", `/api/v1/reports/${encodeURIComponent(String(id))}`);
        return (body.report ?? body) as Record<string, unknown>;
      },
      create: async (input) => {
        const body = await this.request<{ report?: Record<string, unknown> }>("POST", "/api/v1/reports", input);
        return (body.report ?? body) as Record<string, unknown>;
      },
    };
  }

  /** Events waiting to be sent. */
  get pending(): number {
    return this.queue.length;
  }

  /**
   * Queues an off-chain event and returns its idempotency key. Never throws
   * for network problems: events are batched, retried, and errors reported
   * through `onError`. Call `flush()` before a short-lived process exits.
   */
  track(name: string, properties: TrackProperties = {}, options: TrackOptions = {}): string {
    if (typeof name !== "string" || !name.trim()) throw new BlocRAError("track() needs an event name");
    const { account, txHash, amount, asset, occurredAt, ...rest } = properties;
    const idempotencyKey = options.idempotencyKey ?? randomId();
    const event: EventPayload = {
      name: name.trim(),
      idempotency_key: idempotencyKey,
      occurred_at: unixSeconds(occurredAt),
      properties: rest,
    };
    if (account) event.account = account;
    if (txHash) event.tx_hash = txHash;
    if (amount !== undefined && amount !== null && amount !== "") event.amount = String(amount);
    if (asset) event.asset = asset;
    this.queue.push(event);
    if (this.queue.length > this.maxQueue) {
      const dropped = this.queue.splice(0, this.queue.length - this.maxQueue);
      this.onError?.(new BlocRAError(`Dropped ${dropped.length} event(s): the queue is full (maxQueue ${this.maxQueue})`));
    }
    if (this.queue.length >= this.batchSize) {
      // A running send keeps draining the queue, so it picks this batch up too.
      if (!this.sending) void this.flush().catch(() => undefined);
    } else {
      this.schedule();
    }
    return idempotencyKey;
  }

  private schedule() {
    if (this.timer || this.flushIntervalMs === 0) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush().catch(() => undefined);
    }, this.flushIntervalMs);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /**
   * Sends every queued event now. Only one send runs at a time: if one is
   * already running (an automatic send from track()), flush() waits for it
   * and reports its counts. If a batch still fails after the retries, its
   * events go back to the front of the queue (so a later flush can send
   * them) and the promise rejects.
   */
  async flush(): Promise<FlushResult> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.sending) {
      const run = this.drain().finally(() => {
        if (this.sending === run) this.sending = null;
      });
      this.sending = run;
    }
    return this.sending;
  }

  private async drain(): Promise<FlushResult> {
    const total: FlushResult = { accepted: 0, duplicates: 0, rejected: [] };
    while (this.queue.length) {
      const batch = this.queue.splice(0, this.batchSize);
      try {
        const res = await this.request<Partial<FlushResult>>("POST", "/api/v1/events", { events: batch });
        total.accepted += res.accepted ?? 0;
        total.duplicates += res.duplicates ?? 0;
        for (const r of res.rejected ?? []) {
          total.rejected.push({ ...r, idempotency_key: batch[r.index]?.idempotency_key });
        }
      } catch (e) {
        const err = e instanceof BlocRAError ? e : new BlocRAError(String(e));
        // A 4xx other than 408/429 will never succeed: don't requeue it.
        const permanent = err.status !== null && err.status >= 400 && err.status < 500 && !RETRY_STATUS.has(err.status);
        if (!permanent) this.queue.unshift(...batch);
        this.onError?.(err);
        throw err;
      }
    }
    return total;
  }

  /** Sends what is queued and stops the timer. */
  async close(): Promise<FlushResult> {
    return this.flush();
  }

  /** Event counts by name and day, amount totals and saved recipe values (scope metrics:read). */
  async metrics(query: MetricsQuery = {}): Promise<Metrics> {
    const params = new URLSearchParams();
    if (query.from !== undefined) params.set("from", queryValue(query.from));
    if (query.to !== undefined) params.set("to", queryValue(query.to));
    if (query.name) params.set("name", query.name);
    const qs = params.toString();
    const { success: _ok, ...metrics } = await this.request<Metrics & { success?: boolean }>("GET", `/api/v1/metrics${qs ? `?${qs}` : ""}`);
    return metrics;
  }

  /** The project this key belongs to, its public sources and the key's scopes. */
  async project(): Promise<ProjectInfo> {
    const { project, sources, key } = await this.request<ProjectInfo>("GET", "/api/v1/project");
    return { project, sources, key };
  }

  /**
   * Verifies a BlocRA-signed report locally: an envelope object, its JSON
   * text, or a .md report file's text. Without `trustedKeys`, the key the
   * API publishes at /api/attestation/key is trusted (result.trustedFrom
   * says which was used).
   */
  async verify(report: SignedEnvelope | string, options: VerifyOptions = {}): Promise<VerifyResult & { trustedFrom: "pinned" | "server" }> {
    return verifyReport(report, { baseUrl: this.baseUrl, fetch: this.fetchImpl, ...options });
  }

  /** A JSON request to the API with the key, timeout and retries. */
  async request<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
    let attempt = 0;
    for (;;) {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : null;
      let res: Response;
      try {
        res = await this.fetchImpl(`${this.baseUrl}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${this.apiKey}`,
            accept: "application/json",
            ...(body !== undefined ? { "content-type": "application/json" } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller?.signal,
        });
      } catch (e) {
        if (timer) clearTimeout(timer);
        if (attempt >= this.maxRetries) {
          const why = e instanceof Error && e.name === "AbortError" ? `timed out after ${this.timeoutMs} ms` : e instanceof Error ? e.message : String(e);
          throw new BlocRAError(`Could not reach BlocRA (${why})`);
        }
        await sleep(backoffMs(attempt++, this.retryBaseMs));
        continue;
      }
      if (timer) clearTimeout(timer);
      if (res.ok) {
        const text = await res.text();
        return (text ? JSON.parse(text) : {}) as T;
      }
      if (RETRY_STATUS.has(res.status) && attempt < this.maxRetries) {
        await sleep(backoffMs(attempt++, this.retryBaseMs, res.headers.get("retry-after")));
        continue;
      }
      let parsed: unknown = null;
      try {
        parsed = await res.json();
      } catch {
        parsed = null;
      }
      const msg = (parsed as { message?: string } | null)?.message ?? `HTTP ${res.status}`;
      throw new BlocRAError(`BlocRA ${method} ${path} failed: ${msg}`, res.status, parsed);
    }
  }
}
