// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CollectionViewMenu } from "@/components/common/CollectionViewMenu";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("CollectionViewMenu", () => {
  it("offers Windows layout and view types and persists the choice", () => {
    render(<CollectionViewMenu screen="test-catalog" defaultView="medium" />);
    fireEvent.click(screen.getByRole("button", { name: /View/ }));
    for (const label of ["Large", "Medium", "Small", "List", "Details", "Tiles", "Content", "Custom"]) {
      expect(screen.getByRole("menuitemradio", { name: label })).toBeTruthy();
    }
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Tiles" }));
    expect(window.localStorage.getItem("jbt.collection-view.test-catalog")).toContain("tiles");
  });
});
