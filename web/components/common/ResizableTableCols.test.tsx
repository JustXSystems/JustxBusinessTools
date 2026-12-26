/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QGV1_LINE_COLS } from "@/lib/resizable-table-cols";
import { ResizableColGroup, ResizableTh, useResizableTableCols } from "./ResizableTableCols";

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.body.classList.remove("is-rtc-resizing");
});

function Harness() {
  const cols = useResizableTableCols("test.line", QGV1_LINE_COLS);
  return (
    <table className={`rtc-table${cols.activeId ? " is-col-resizing" : ""}`} style={cols.tableStyle}>
      <ResizableColGroup cols={QGV1_LINE_COLS} widths={cols.widths} />
      <thead>
        <tr>
          {QGV1_LINE_COLS.map((col) => (
            <ResizableTh
              key={col.id}
              col={col}
              widths={cols.widths}
              activeId={cols.activeId}
              beginResize={cols.beginResize}
              nudge={cols.nudge}
              reset={cols.reset}
            >
              {col.id === "desc" ? "Description" : col.id}
            </ResizableTh>
          ))}
        </tr>
      </thead>
    </table>
  );
}

describe("ResizableTableCols", () => {
  it("lets the description column grow from the keyboard and reset", () => {
    render(<Harness />);
    const handle = screen.getByRole("separator", { name: "Resize Description column" });
    handle.focus();
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(JSON.parse(localStorage.getItem("test.line.cols") || "{}").desc).toBeGreaterThanOrEqual(148);
    fireEvent.keyDown(handle, { key: "Home" });
    expect(JSON.parse(localStorage.getItem("test.line.cols") || "{}").desc).toBeUndefined();
  });
});
