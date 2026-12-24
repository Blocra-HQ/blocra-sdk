// verify(): one call that accepts any form a BlocRA report travels in.
import { verifyEnvelope, verifyReportFile, type VerifyResult } from "./verify.js";
import { parseMarkdown } from "./markdown.js";
import type { SignedEnvelope } from "./types.js";

export interface VerifyOptions {
  /** Signer key(s) (G...) to trust. Pin these for a strong check; otherwise the API's published key is used. */
  trustedKeys?: string | string[];
  /** API origin to fetch the published key from when no key is pinned. */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** A SubtleCrypto to use (defaults to globalThis.crypto.subtle). */
  subtle?: SubtleCrypto;
}

const DEFAULT_BASE_URL = "https://blocra-backend.onrender.com";

/** The signing key the BlocRA API publishes at /api/attestation/key. */
export async function fetchSigningKey(baseUrl = DEFAULT_BASE_URL, f: typeof fetch = globalThis.fetch): Promise<string> {
  const res = await f(`${baseUrl.replace(/\/+$/, "").replace(/\/api$/, "")}/api/attestation/key`, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`Could not fetch the BlocRA signing key (HTTP ${res.status})`);
  const body = (await res.json()) as { signer?: string; data?: { signer?: string } };
  const key = body.signer ?? body.data?.signer;
  if (!key) throw new Error("The BlocRA API did not return a signing key");
  return key;
}

/**
 * Verifies a BlocRA-signed report: a signed envelope object, its JSON text,
 * or the text of a .md report (whose body must also match the signed data).
 */
export async function verifyReport(
  report: SignedEnvelope | string,
  options: VerifyOptions = {},
): Promise<VerifyResult & { trustedFrom: "pinned" | "server" }> {
  const pinned = (Array.isArray(options.trustedKeys) ? options.trustedKeys : [options.trustedKeys]).filter(
    (k): k is string => typeof k === "string" && k.length > 0,
  );
  const trustedFrom = pinned.length ? ("pinned" as const) : ("server" as const);
  const trusted = pinned.length ? pinned : [await fetchSigningKey(options.baseUrl, options.fetch ?? globalThis.fetch)];
  if (typeof report !== "string") {
    return { ...(await verifyEnvelope(report, trusted, options.subtle)), format: "json", trustedFrom };
  }
  const isMarkdown = parseMarkdown(report).envelope !== null || !report.trimStart().startsWith("{");
  return { ...(await verifyReportFile(isMarkdown ? "report.md" : "report.json", report, trusted, options.subtle)), trustedFrom };
}

export { verifyEnvelope, verifyReportFile, sha256Hex, ed25519Supported, type VerifyResult } from "./verify.js";
export { parseMarkdown, renderMarkdown, renderBody, bodyMatchesReport } from "./markdown.js";
export type { Attestation, SignedEnvelope } from "./types.js";
