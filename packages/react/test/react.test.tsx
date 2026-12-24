import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { verifyReport } from "@blocra/sdk";
import { BarChart, LineChart, VerifiedBadgeView, badgeState, compactNumber, labelIndexes, niceTicks, VerifiedBadge } from "../src/index";

const fixture = (f: string) => readFileSync(resolve(__dirname, "../../sdk/test/fixtures", f), "utf8");

describe("theme helpers", () => {
  it("compactNumber", () => {
    expect(compactNumber(1234)).toBe("1.2K");
    expect(compactNumber(3_400_000)).toBe("3.4M");
    expect(compactNumber(12.345)).toBe("12.35");
    expect(compactNumber(0.012345)).toBe("0.012");
    expect(compactNumber(NaN)).toBe("—");
  });
  it("niceTicks gives about four round ticks from zero", () => {
    expect(niceTicks(3, 97)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(0, 0)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(niceTicks(-40, 60)[0]).toBeLessThanOrEqual(-40);
  });
  it("labelIndexes keeps labels 40 px apart", () => {
    expect(labelIndexes(10, 1000)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(labelIndexes(100, 400)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
  });
});

const data = [
  { day: "Dec 1", calls: 120, failed: 4 },
  { day: "Dec 2", calls: 180, failed: null },
  { day: "Dec 3", calls: 150, failed: 9 },
];

describe("charts", () => {
  it("LineChart: thin straight lines, flat 10% area, legend for two series", () => {
    const html = renderToStaticMarkup(
      createElement(LineChart, { data, x: "day", y: ["calls", "failed"], names: { calls: "Calls", failed: "Failed" }, area: true, title: "Activity", description: "Calls per day" }),
    );
    expect(html).toContain('stroke-width="1.75"');
    expect(html).toContain('fill-opacity="0.1"');
    expect(html).not.toMatch(/linearGradient|<circle/);
    expect(html).toContain("Activity");
    expect(html).toContain("Calls per day");
    expect(html).toContain("Failed");
    expect(html).toContain("var(--blocra-blue, #007aff)");
    expect(html).toContain("var(--blocra-orange, #ff9500)");
    // The null splits the second series into two runs, so the line has a gap.
    const failedPath = html.match(/<path d="([^"]+)" fill="none" stroke="var\(--blocra-orange/)![1];
    expect(failedPath.match(/M/g)!.length).toBe(2);
    // Compact value ticks, about four of them.
    expect(html).toContain(">200<");
  });

  it("BarChart: columns at most 28 px wide", () => {
    const html = renderToStaticMarkup(createElement(BarChart, { data, x: "day", y: "calls", initialWidth: 2000 }));
    const widths = [...html.matchAll(/<path d="M([\d.]+),[\d.]+V[\d.]+Q[\d.]+,[\d.]+ [\d.]+,[\d.]+H([\d.]+)/g)].map((m) => Number(m[2]) - Number(m[1]));
    expect(widths.length).toBe(3);
    for (const w of widths) expect(w).toBe(28 - 2); // capped at 28 px; the match ends where the 2 px top-right corner starts
  });

  it("BarChart stacked sums the series", () => {
    const html = renderToStaticMarkup(createElement(BarChart, { data, x: "day", y: ["calls", "failed"], stacked: true }));
    expect(html).toContain(">200<");
  });

  it("an empty chart is one grey line", () => {
    const html = renderToStaticMarkup(createElement(LineChart, { data: [], x: "day", y: "calls", emptyText: "Collecting data…" }));
    expect(html).toContain("Collecting data…");
    expect(html).not.toContain("<svg");
  });
});

describe("VerifiedBadge", () => {
  const env = JSON.parse(fixture("signed-contract.json"));
  const key = env.attestation.signer;

  it("shows Verified with subject, period and signer for a valid report", async () => {
    const state = badgeState(await verifyReport(env, { trustedKeys: key }));
    expect(state.status).toBe("verified");
    expect(state.subject).toBe("Contract CDL74R…IGWA");
    expect(state.period).toBe("2026-10-31 → 2026-11-06");
    const html = renderToStaticMarkup(createElement(VerifiedBadgeView, { state, href: "https://example.test/r/1" }));
    expect(html).toContain("Verified by BlocRA");
    expect(html).toContain('data-status="verified"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain(`${key.slice(0, 4)}…${key.slice(-4)}`);
  });

  it("shows Not verified, with the reasons in the title, for a tampered report", async () => {
    const report = JSON.parse(env.report_json);
    report.kpis = { ...report.kpis, injected: 1 };
    const state = badgeState(await verifyReport({ ...env, report_json: JSON.stringify(report) }, { trustedKeys: key }));
    expect(state.status).toBe("failed");
    const html = renderToStaticMarkup(createElement(VerifiedBadgeView, { state }));
    expect(html).toContain("Not verified");
    expect(html).toContain("payload_sha256 does not match the report");
  });

  it("verifies a .md report too", async () => {
    const state = badgeState(await verifyReport(fixture("signed-relayed.md"), { trustedKeys: JSON.parse(fixture("signed-relayed.json")).attestation.signer }));
    expect(state.status).toBe("verified");
  });

  it("renders a checking state on the server", () => {
    const html = renderToStaticMarkup(createElement(VerifiedBadge, { report: env, trustedKeys: key }));
    expect(html).toContain("Checking signature…");
    expect(html).toContain('data-status="checking"');
  });
});
