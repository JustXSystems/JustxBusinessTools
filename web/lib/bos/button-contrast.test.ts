import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const packCss = readFileSync(path.resolve(__dirname, "../../styles/bos-pack.css"), "utf8");
const bosCss = readFileSync(path.resolve(__dirname, "../../components/bos/styles/bos.components.css"), "utf8");

function ruleBody(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`selector not found: ${selector}`);
  return css.slice(start, css.indexOf("}", start));
}

describe("BOS secondary button contrast", () => {
  it("paints pack secondary labels with BOS text, not host --text-hi", () => {
    const body = ruleBody(packCss, 'html[data-pack="bos"] .btn-secondary');
    expect(body).toMatch(/color:\s*var\(--bos-text/);
    expect(body).not.toMatch(/color:\s*var\(--text-hi\)/);
  });

  it("keeps BosRoot secondary buttons on --bos-text even when host scheme differs", () => {
    const start = bosCss.indexOf(".bos .btn.btn-secondary");
    expect(start).toBeGreaterThan(-1);
    const body = bosCss.slice(start, bosCss.indexOf("}", start));
    expect(body).toMatch(/color:\s*var\(--bos-text\)/);
  });
});
