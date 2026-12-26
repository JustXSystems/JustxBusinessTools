/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ComposePreviewSplit } from "@/components/layout/ComposePreviewSplit";

function mockMatchMedia(matches: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
    onchange: null,
  }));
}

beforeEach(() => {
  mockMatchMedia(false);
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
    expect(screen.getByText("Composer body").closest(".cps-pane-body")).toBeTruthy();
    expect(screen.getByText("Preview body").closest(".cps-pane-body")).toBeTruthy();
  });

  it("uses exclusive Composer / PDF preview tabs on a narrow screen", () => {
    mockMatchMedia(true);
    render(
      <ComposePreviewSplit
        storageKey="test.mobile"
        compose={<div>Composer body</div>}
        preview={<div>Preview body</div>}
      />,
    );

    expect(screen.getByRole("tab", { name: "Composer" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Composer body").closest("[hidden]")).toBeNull();
    expect(screen.getByText("Preview body").closest("[hidden]")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "PDF preview" }));
    expect(screen.getByRole("tab", { name: "PDF preview" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Preview body").closest("[hidden]")).toBeNull();
    expect(screen.getByText("Composer body").closest("[hidden]")).toBeTruthy();
  });
});
