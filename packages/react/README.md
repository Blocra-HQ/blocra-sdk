# @blocra/react

React components for BlocRA: a `<VerifiedBadge>` for signed reports, and line and bar charts that follow BlocRA's chart rules: thin straight lines, a flat 10% area, slim columns, one faint grid, compact numbers and one accent colour. Plain SVG, no chart library.

```tsx
import { VerifiedBadge, LineChart, BarChart } from "@blocra/react";

<VerifiedBadge report={signedReport} trustedKeys="GB5H...MCKT" href="https://blocra-app.vercel.app/verified/..." />

<LineChart data={daily} x="day" y="calls" area title="Calls" description="Per day" />
<BarChart data={daily} x="day" y={["succeeded", "failed"]} names={{ succeeded: "Succeeded", failed: "Failed" }} stacked />
```

The badge checks the signature in the reader's browser (WebCrypto Ed25519) and shows "Verified by BlocRA" with the subject and period, or "Not verified" with the reasons in its tooltip. `VerifiedBadgeView` renders a given state without checking (for SSR).

Colours are CSS variables with Apple system colour fallbacks, so a page can restyle them, for example for dark mode:

```css
.dark { --blocra-blue: #0a84ff; --blocra-orange: #ff9f0a; --blocra-grid: rgba(84, 84, 88, 0.6); --blocra-muted: rgba(235, 235, 245, 0.6); }
```

Peer dependencies: `react` 17+ and `@blocra/sdk`. MIT licensed.
