// The SDK renders and parses reports exactly like blocra-cli and the website.
// test/fixtures is a copy of blocra-cli's golden files; when the CLI is checked
// out next to this repo (or BLOCRA_CLI_DIR is set) the copy must be identical.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { renderBody, renderMarkdown, parseMarkdown, bodyMatchesReport } from "../src/index";

const fixtures = resolve(__dirname, "fixtures");
const read = (p: string) => readFileSync(join(fixtures, p), "utf8");
const signed = readdirSync(fixtures).filter((f) => /^signed-.*\.json$/.test(f));
const cases = readdirSync(join(fixtures, "render")).filter((f) => f.endsWith(".json"));

describe("renderer parity with blocra-cli golden files", () => {
  it("has fixtures", () => {
    expect(signed.length).toBeGreaterThanOrEqual(3);
    expect(cases.length).toBeGreaterThanOrEqual(4);
  });

  for (const f of signed) {
    it(`renderMarkdown(${f}) is byte-identical`, () => {
      expect(renderMarkdown(JSON.parse(read(f)))).toBe(read(f.replace(/\.json$/, ".md")));
    });
    it(`parseMarkdown round-trips ${f}`, () => {
      const env = JSON.parse(read(f));
      const { body, envelope } = parseMarkdown(read(f.replace(/\.json$/, ".md")));
      expect(envelope).toEqual(env);
      expect(bodyMatchesReport(body, JSON.parse(env.report_json), env.attestation)).toBe(true);
    });
  }

  for (const f of cases) {
    it(`renderBody(render/${f}) is byte-identical`, () => {
      const { report, attestation } = JSON.parse(read(join("render", f)));
      expect(renderBody(report, attestation)).toBe(read(join("render", f.replace(/\.json$/, ".md"))));
    });
  }

  const cli = resolve(process.env.BLOCRA_CLI_DIR ?? resolve(__dirname, "../../../../blocra-cli"), "test", "fixtures");
  it.skipIf(!existsSync(cli))("the fixtures match blocra-cli's copy", () => {
    const list = (d: string): string[] =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(join(d, e.name)).map((x) => join(e.name, x)) : [e.name]));
    const ours = list(fixtures).sort();
    expect(list(cli).sort()).toEqual(ours);
    for (const f of ours) expect(read(f), f).toBe(readFileSync(join(cli, f), "utf8"));
  });
});
