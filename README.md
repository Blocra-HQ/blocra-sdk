# BlocRA SDK

| Package | |
|---|---|
| [`@blocra/sdk`](packages/sdk) | Send app events, read metrics and reports, verify signed reports. Zero dependencies, Node 20+ and edge runtimes. |
| [`@blocra/react`](packages/react) | `<VerifiedBadge>`, `<LineChart>`, `<BarChart>`. |

```sh
npm install @blocra/sdk          # React components: npm install @blocra/react
```

```ts
import { BlocRA } from "@blocra/sdk";

const blocra = new BlocRA({ apiKey: process.env.BLOCRA_KEY! });
blocra.track("payment_settled", { account: "G...", txHash, amount: "25", asset: "USDC" });
await blocra.flush();
```

## Develop

```sh
npm install
npm test            # unit tests: batching, retries, idempotency, verify against the CLI's golden files, React
npm run build       # ESM + CJS for both packages
npm run typecheck
npm run gen:api     # regenerate packages/sdk/src/api.ts from blocra-backend's openapi.json (OPENAPI=path to override)
BLOCRA_IT_URL=http://127.0.0.1:5104 BLOCRA_IT_KEY=blc_sk_... npm run test:it   # against a running backend
```

`packages/sdk/test/fixtures` is a copy of `blocra-cli/test/fixtures`. When blocra-cli is checked out next to this repo, the tests also check that the copy is identical. Report verification and the Markdown renderer are shared with the CLI and the website (`blocra-frontend/src/lib/blocra`): change all three together.
