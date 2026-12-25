// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketCartButton } from "@/components/market/MarketCartButton";

afterEach(cleanup);

describe("MarketCartButton", () => {
  it("keeps the full cart action as the accessible name", () => {
    const onClick = vi.fn();
    render(<MarketCartButton inCart={false} label="Add On-Premise to cart" onClick={onClick} />);
    const btn = screen.getByRole("button", { name: "Add On-Premise to cart" });
    expect(btn.querySelector("svg")).toBeTruthy();
    expect(btn.textContent).toBe("");
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("labels the in-cart state as remove", () => {
    render(<MarketCartButton inCart label="Remove from cart" onClick={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Remove from cart" })).toBeTruthy();
  });
});
