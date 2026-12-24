import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BlocRA, parseMarkdown, renderMarkdown, verifyReport, type SignedEnvelope } from "../src/index";

const fixtures = resolve(__dirname, "fixtures");
const read = (p: string) => readFileSync(join(fixtures, p), "utf8");
const names = readdirSync(fixtures).filter((f) => /^signed-.*\.json$/.test(f));
const env = (f: string): SignedEnvelope => JSON.parse(read(f));
const OTHER_KEY = "GB5HEBP2MFNHUPV6RM3GZRLWMUAPMAJ7CL63WHFW65RKYKZMYKTZMCKT";

describe("verifyReport against blocra-cli fixtures", () => {
  for (const f of names) {
    const e = env(f);
    const key = e.attestation.signer;

    it(`${f}: envelope object verifies`, async () => {
      const r = await verifyReport(e, { trustedKeys: key });
      expect(r.reasons).toEqual([]);
      expect(r.ok).toBe(true);
      expect(r.sha256).toBe(e.attestation.payload_sha256);
      expect(r.trustedFrom).toBe("pinned");
    });

    it(`${f}: JSON text and .md text verify`, async () => {
      expect((await verifyReport(read(f), { trustedKeys: key })).ok).toBe(true);
      const md = await verifyReport(read(f.replace(/\.json$/, ".md")), { trustedKeys: [key] });
      expect(md.format).toBe("md");
      expect(md.ok).toBe(true);
    });

    it(`${f}: a tampered report fails`, async () => {
      const report = JSON.parse(e.report_json);
      report.version = (report.version ?? 0) + 1;
      const r = await verifyReport({ ...e, report_json: JSON.stringify(report) }, { trustedKeys: key });
      expect(r.ok).toBe(false);
      expect(r.reasons).toContain("payload_sha256 does not match the report");
      expect(r.reasons.join(" ")).toMatch(/Signature is not valid/);
    });

    it(`${f}: a flipped signature byte fails`, async () => {
      const sig = e.attestation.signature;
      const flipped = (sig[0] === "0" ? "1" : "0") + sig.slice(1);
      const r = await verifyReport({ ...e, attestation: { ...e.attestation, signature: flipped } }, { trustedKeys: key });
      expect(r.ok).toBe(false);
    });

    it(`${f}: an edited figure in the Markdown body fails`, async () => {
      const md = read(f.replace(/\.json$/, ".md"));
      const { body } = parseMarkdown(md);
      const edited = body.replace(/\d/, (d) => String((Number(d) + 1) % 10));
      expect(edited).not.toBe(body);
      const r = await verifyReport(md.replace(body, edited), { trustedKeys: key });
      expect(r.ok).toBe(false);
      expect(r.reasons.join(" ")).toMatch(/edited after signing/);
    });

    it(`${f}: an untrusted signer fails`, async () => {
      const r = await verifyReport(e, { trustedKeys: OTHER_KEY });
      expect(r.ok).toBe(false);
      expect(r.reasons[0]).toMatch(/not by the trusted BlocRA key/);
    });
  }

  it("re-rendering keeps the signature valid", async () => {
    const e = env(names[0]);
    const r = await verifyReport(renderMarkdown(e), { trustedKeys: e.attestation.signer });
    expect(r.ok).toBe(true);
  });

  it("rejects text that is not a signed report", async () => {
    const r = await verifyReport("# just markdown\n", { trustedKeys: OTHER_KEY });
    expect(r.ok).toBe(false);
    expect(r.reasons).toEqual(["No BlocRA signature found"]);
  });

  it("without pinned keys, trusts the key the API publishes", async () => {
    const e = env(names[0]);
    const fetch = vi.fn(async (url: string) => {
      expect(url).toBe("https://api.example.test/api/attestation/key");
      return new Response(JSON.stringify({ success: true, algorithm: "ed25519", signer: e.attestation.signer }));
    });
    const client = new BlocRA({ apiKey: "blc_pk_test", baseUrl: "https://api.example.test/api/", fetch: fetch as unknown as typeof globalThis.fetch });
    const r = await client.verify(e);
    expect(r.ok).toBe(true);
    expect(r.trustedFrom).toBe("server");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
