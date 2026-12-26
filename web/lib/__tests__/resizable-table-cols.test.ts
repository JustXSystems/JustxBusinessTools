/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  QGV1_LINE_COLS,
  applyColWidth,
  clampColWidth,
  readStoredColWidths,
  resetColWidth,
  tableMinWidthPx,
  writeStoredColWidths,
} from "@/lib/resizable-table-cols";

afterEach(() => {
  localStorage.clear();
});

describe("resizable table columns", () => {
  it("clamps a dragged width to the column min and max", () => {
    const desc = QGV1_LINE_COLS[0]!;
    expect(clampColWidth(desc, 40)).toBe(140);
    expect(clampColWidth(desc, 900)).toBe(640);
    expect(clampColWidth(desc, 221.6)).toBe(222);
  });

  it("keeps description flexible until a width is stored, then sums explicit widths", () => {
    expect(tableMinWidthPx(QGV1_LINE_COLS, {})).toBe(140 + 64 + 80 + 62 + 58 + 104 + 44);
    expect(tableMinWidthPx(QGV1_LINE_COLS, { desc: 320 })).toBe(320 + 64 + 80 + 62 + 58 + 104 + 44);
  });

  it("persists composer column widths and restores description after reset", () => {
    const next = applyColWidth(QGV1_LINE_COLS, {}, "desc", 280);
    writeStoredColWidths("jbt.qgv1.line", next);
    expect(readStoredColWidths("jbt.qgv1.line", QGV1_LINE_COLS)).toEqual({ desc: 280 });
    expect(resetColWidth(next, "desc")).toEqual({});
  });
});
