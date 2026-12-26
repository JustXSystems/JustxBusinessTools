/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ComposePreviewSplit } from "@/components/layout/ComposePreviewSplit";

beforeEach(() => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
    onchange: null,
  }));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("ComposePreviewSplit", () => {
  it("minimizes composer or preview exclusively so the other pane can fill the screen", () => {
    render(
      <ComposePreviewSplit
        storageKey="test.split"
        compose={<div>Composer body</div>}
        preview={<div>Preview body</div>}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Minimize Composer" }));
    expect(screen.getByRole("button", { name: "Show Composer" })).toBeTruthy();
    expect(screen.getByText("Preview body")).toBeTruthy();
    expect(screen.queryByRole("separator", { name: "Resize composer and preview" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Minimize PDF preview" }));
    expect(screen.getByRole("button", { name: "Show PDF preview" })).toBeTruthy();
    expect(screen.getByText("Composer body")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show Composer" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show PDF preview" }));
    expect(screen.getByRole("separator", { name: "Resize composer and preview" })).toBeTruthy();
    expect(screen.getByText("Composer body")).toBeTruthy();
    expect(screen.getByText("Preview body")).toBeTruthy();
  });
});
