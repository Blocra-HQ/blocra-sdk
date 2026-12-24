// <VerifiedBadge>: checks a BlocRA-signed report in the reader's browser
// (WebCrypto Ed25519, no server trust needed when a key is pinned) and shows
// the result as a small pill. Green check: the signature is valid and made by
// a trusted key; red: it is not; grey: checking or unsupported.
import { useEffect, useState, type CSSProperties } from "react";
import { verifyReport, type SignedEnvelope, type VerifyOptions, type VerifyResult } from "@blocra/sdk/verify";
import { COLORS, FONT } from "./theme.js";

export type BadgeStatus = "checking" | "verified" | "failed" | "unsupported";

export interface BadgeState {
  status: BadgeStatus;
  /** "USDC (issuer GA5Z…KZVN)", from the signed report. */
  subject: string | null;
  /** "2026-11-01 → 2026-11-30", from the signed report. */
  period: string | null;
  signer: string | null;
  reasons: string[];
}

/** Turns a verification result into what the badge shows. */
export function badgeState(result: VerifyResult | null, error?: unknown): BadgeState {
  if (error) return { status: "failed", subject: null, period: null, signer: null, reasons: [error instanceof Error ? error.message : String(error)] };
  if (!result) return { status: "checking", subject: null, period: null, signer: null, reasons: [] };
  const r = result.report ?? {};
  const subject = (r.subject?.label ?? r.subject?.id ?? null) as string | null;
  const p = r.period ?? {};
  const from = p.from ?? p.start ?? null;
  const to = p.to ?? p.end ?? null;
  return {
    status: result.unsupported ? "unsupported" : result.ok ? "verified" : "failed",
    subject,
    period: from && to ? `${String(from).slice(0, 10)} → ${String(to).slice(0, 10)}` : null,
    signer: result.envelope?.attestation?.signer ?? null,
    reasons: result.reasons,
  };
}

const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;

const TONE: Record<BadgeStatus, { fg: string; label: string }> = {
  checking: { fg: COLORS.muted, label: "Checking signature…" },
  verified: { fg: COLORS.green, label: "Verified by BlocRA" },
  failed: { fg: COLORS.red, label: "Not verified" },
  unsupported: { fg: COLORS.muted, label: "Can't check here" },
};

function Mark({ status }: { status: BadgeStatus }) {
  const common = { width: 14, height: 14, viewBox: "0 0 16 16", "aria-hidden": true, style: { flex: "none" } } as const;
  if (status === "verified")
    return (
      <svg {...common}>
        <circle cx="8" cy="8" r="8" fill="currentColor" />
        <path d="M4.6 8.3l2.2 2.2 4.6-4.8" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  if (status === "failed")
    return (
      <svg {...common}>
        <circle cx="8" cy="8" r="8" fill="currentColor" />
        <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  return (
    <svg {...common}>
      <circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray={status === "checking" ? "3 2.5" : undefined} />
    </svg>
  );
}

export interface VerifiedBadgeViewProps {
  state: BadgeState;
  /** Where the badge links to (for example the report's public page). */
  href?: string;
  /** Hide the subject and period, show the label only. */
  compact?: boolean;
  className?: string;
  style?: CSSProperties;
}

/** The badge for a given state, without doing any verification (useful for SSR and tests). */
export function VerifiedBadgeView({ state, href, compact, className, style }: VerifiedBadgeViewProps) {
  const tone = TONE[state.status];
  const details = !compact && state.status === "verified" ? [state.subject, state.period].filter(Boolean).join(" · ") : "";
  const title =
    state.status === "verified"
      ? `Signature valid. Signed by ${state.signer ?? "BlocRA"}.`
      : state.reasons.join("\n") || tone.label;
  const body = (
    <>
      <span style={{ color: tone.fg, display: "inline-flex" }}>
        <Mark status={state.status} />
      </span>
      <span style={{ fontWeight: 600 }}>{tone.label}</span>
      {details && <span style={{ color: COLORS.muted, fontWeight: 400 }}>{details}</span>}
      {!compact && state.status === "verified" && state.signer && (
        <span style={{ color: COLORS.muted, fontFamily: "ui-monospace, 'SF Mono', 'JetBrains Mono', monospace", fontSize: 11 }}>{short(state.signer)}</span>
      )}
    </>
  );
  const css: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    padding: "4px 10px 4px 6px",
    borderRadius: 999,
    border: `1px solid ${COLORS.grid}`,
    background: COLORS.surface,
    color: COLORS.text,
    fontFamily: FONT,
    fontSize: 12,
    lineHeight: 1.4,
    textDecoration: "none",
    whiteSpace: "nowrap",
    ...style,
  };
  const a11y = { role: "status", "aria-live": "polite" as const, "data-status": state.status, title, className };
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" style={css} {...a11y}>
      {body}
    </a>
  ) : (
    <span style={css} {...a11y}>
      {body}
    </span>
  );
}

export interface VerifiedBadgeProps extends Omit<VerifiedBadgeViewProps, "state">, VerifyOptions {
  /** The signed report: an envelope object, its JSON text, or a .md report's text. */
  report: SignedEnvelope | string | null | undefined;
  /** Called once the check finishes. */
  onResult?: (result: VerifyResult | null, error?: unknown) => void;
}

/** Verifies `report` in the browser and shows the result. */
export function VerifiedBadge({ report, trustedKeys, baseUrl, fetch, subtle, onResult, ...view }: VerifiedBadgeProps) {
  const [state, setState] = useState<BadgeState>(() => badgeState(null));
  const keys = Array.isArray(trustedKeys) ? trustedKeys.join(",") : trustedKeys ?? "";
  useEffect(() => {
    let live = true;
    setState(badgeState(null));
    if (!report) {
      setState(badgeState(null, new Error("No report to check")));
      return;
    }
    verifyReport(report, { trustedKeys: keys ? keys.split(",") : undefined, baseUrl, fetch, subtle }).then(
      (r) => {
        if (!live) return;
        setState(badgeState(r));
        onResult?.(r);
      },
      (e) => {
        if (!live) return;
        setState(badgeState(null, e));
        onResult?.(null, e);
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, keys, baseUrl]);
  return <VerifiedBadgeView state={state} {...view} />;
}
