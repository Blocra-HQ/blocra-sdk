// The report renderer shared with blocra-cli (Rust) and the BlocRA website.
// The implementation in markdown-impl.ts is vendored byte for byte from the
// website; test/parity.test.ts checks it against blocra-cli's golden files.
import * as impl from "./markdown-impl.js";
import type { Attestation, SignedEnvelope } from "./types.js";

/** The report body (everything except the embedded attestation). */
export const renderBody: (report: unknown, attestation?: Attestation | null) => string = impl.renderBody;
/** Full verifiable Markdown file: body plus the embedded signed envelope. */
export const renderMarkdown: (envelope: SignedEnvelope) => string = impl.renderMarkdown;
/** Splits a Markdown report into its body and embedded envelope (or null). */
export const parseMarkdown: (text: string) => { body: string; envelope: SignedEnvelope | null } = impl.parseMarkdown;
/** True when the body is exactly what renderBody gives for the signed report. */
export const bodyMatchesReport: (body: string, report: unknown, attestation?: Attestation | null) => boolean =
  impl.bodyMatchesReport;
