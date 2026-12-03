import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const stylesDir = path.join(__dirname, "..", "styles");
const css = (name: string) => readFileSync(path.join(stylesDir, name), "utf8").replace(/\r\n/g, "\n");

describe("minimized nav (is-nav-orb) layout", () => {
  it("beats the IMS skin's 256px rail so <main> owns the whole shell", () => {
    // The IMS skin loads after patterns and sets the rail at (0,3,0); the orb rule must be at least as specific
    // AND come with the [data-bos-skin] selector, otherwise <main> is squeezed into the leftover 256px track.
    expect(css("bos.skin-ims.css")).toMatch(/\.bos\[data-bos-skin="ims"\] \.bos-shell \{[^}]*grid-template-columns: 256px/);
    expect(css("bos.patterns.css")).toMatch(
      /\.bos\[data-bos-skin\] \.bos-shell\.is-nav-orb\s*\{\s*grid-template-columns: minmax\(0, 1fr\);/,
    );
  });

  it("leaves the selected nav item to the kit's filter-chip look (no nx override)", () => {
    const patterns = css("bos.patterns.css");
    // The glass-sidebar block must not restyle the active item (it is more specific than the IMS skin's gradient).
    expect(patterns).not.toMatch(/\.bos-nav\.bos-nav-nx \.bos-nav-item\.is-active\s*\{/);
    expect(patterns).toMatch(/\.bos-nav-nx \.bos-nav-item:hover:not\(\.is-active\)/);
    // Reference look both skins share with the nav.
    expect(css("bos.skin-ims.css")).toMatch(/\.bos-filter-chip\.is-active \{ background: var\(--bos-ims-grad\); color: #fff;/);
    expect(css("bos.skin-ims.css")).toMatch(/\.bos-nav-item\.is-active,[^{]*\{\s*background: var\(--bos-ims-grad\);\s*color: #fff;/);
  });

  it("makes <main> span every column", () => {
    expect(css("bos.patterns.css")).toMatch(/\.is-nav-orb > \.bos-shell-main \{[^}]*grid-column: 1 \/ -1;/);
  });
});
