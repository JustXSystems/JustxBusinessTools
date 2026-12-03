/**
 * @vitest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { A4_WIDTH_PX, PAPER_FIT_MIN_WIDTH_PX, PaperFit, paperFitScale } from "./PaperFit";

describe("paperFitScale", () => {
  it("scales the A4 page up or down to fill the column", () => {
    expect(paperFitScale(A4_WIDTH_PX)).toBe(1);
    expect(paperFitScale(1191)).toBeCloseTo(1.5, 2);
    expect(paperFitScale(600)).toBeCloseTo(600 / A4_WIDTH_PX, 5);
  });

  it("caps very wide columns", () => {
    expect(paperFitScale(10_000)).toBe(2.5);
  });

  it("reflows instead of scaling on narrow columns", () => {
    expect(paperFitScale(PAPER_FIT_MIN_WIDTH_PX - 1)).toBeNull();
    expect(paperFitScale(0)).toBeNull();
  });
});

describe("PaperFit", () => {
  it("wraps the page and publishes its layout width", () => {
    render(
      <PaperFit>
        <div>Sheet</div>
      </PaperFit>,
    );
    const host = screen.getByText("Sheet").parentElement!;
    expect(host.className).toBe("paper-fit");
    expect(host.style.getPropertyValue("--paper-w")).toBe(`${A4_WIDTH_PX}px`);
  });
});
