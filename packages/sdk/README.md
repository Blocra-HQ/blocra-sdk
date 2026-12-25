# @blocra/sdk

Send your app's off-chain events to BlocRA, read your metrics and reports, and verify BlocRA-signed reports. Zero dependencies; ESM and CommonJS; Node 20+, Deno, Bun, Cloudflare Workers, Vercel Edge and browsers.

## The five lines

```ts
import { BlocRA } from "@blocra/sdk";

const blocra = new BlocRA({ apiKey: process.env.BLOCRA_KEY! }); // blc_sk_... from Projects → API keys
blocra.track("payment_settled", { account: "G...", txHash, amount: "25", asset: "USDC" });
await blocra.flush(); // before a short-lived process (a serverless function) exits
```

## Sending events

`track(name, properties?, { idempotencyKey? })` queues an event and returns its idempotency key. It never throws for network problems.

- **Batching:** events go out in batches of `batchSize` (default 50, at most 500) or after `flushIntervalMs` (default 2 s).
- **Idempotency:** every event has a key, a random UUID unless you pass one. Pass your own (an order id, a tx hash) and resending is harmless: the server counts it as a duplicate.
- **Retries:** network errors, timeouts, 408, 429 (honouring `Retry-After`) and 5xx are retried with exponential backoff and jitter (`maxRetries`, default 5). The same idempotency keys are reused, so a retry never double counts.
- **When BlocRA is down:** a batch that still fails goes back to the front of the queue for the next `flush()` (up to `maxQueue`, default 10 000; the oldest are dropped past that). Errors reach `onError`. A 400 or 401 is not retried.
- **Matching with on-chain data:** `account`, `txHash`, `amount`, `asset` and `occurredAt` are top-level fields BlocRA uses to match events with Stellar activity; any other property is stored as-is.

## Reading

```ts
await blocra.metrics({ from: "2026-12-01", name: "payment_settled" }); // counts by name and day, amount totals
await blocra.project();
await blocra.reports.list();
await blocra.reports.get(id);
await blocra.reports.create({ period: "2026-Q4" }); // needs a key with reports:write
```

A publishable key (`blc_pk_...`) is read-only and safe in a browser; keep `blc_sk_...` keys on servers.

## Verifying a signed report

```ts
import { verifyReport } from "@blocra/sdk/verify"; // or blocra.verify(report)

const result = await verifyReport(fileText, { trustedKeys: "GB5H...MCKT" });
result.ok;      // true only if every check passed
result.reasons; // why not, in plain words
```

It accepts a signed envelope, its JSON text, or a `.md` report, and checks exactly what `blocra verify` checks: the Ed25519 signature over `report_json`, the signer against the keys you trust, `payload_sha256`, and for Markdown that the text was not edited after signing. Pin `trustedKeys` for a check that doesn't trust the network. Without it, the key the API publishes at `/api/attestation/key` is used, and `result.trustedFrom` is `"server"`.

The Markdown renderer is shared with the CLI and the website. The tests reproduce the CLI's golden files byte for byte.

## Options

| Option | Default | |
|---|---|---|
| `apiKey` | required | `blc_sk_...` or `blc_pk_...` |
| `baseUrl` | `https://blocra-backend.onrender.com` | API origin |
| `batchSize` | 50 | 1–500 |
| `flushIntervalMs` | 2000 | 0 = only on `flush()` |
| `maxRetries` | 5 | |
| `retryBaseMs` | 300 | doubles per retry, 30 s cap |
| `timeoutMs` | 10 000 | per request |
| `maxQueue` | 10 000 | events held while BlocRA is unreachable |
| `onError` | none | errors from background sends |
| `fetch` | `globalThis.fetch` | |

MIT licensed.
