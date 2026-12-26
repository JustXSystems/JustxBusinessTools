/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CustomerNameSuggest } from "./CustomerNameSuggest";

beforeEach(() => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
});

const noop = () => undefined;

describe("CustomerNameSuggest labels", () => {
  it("shows the customer / company name field label", () => {
    render(
      <CustomerNameSuggest
        value=""
        suggestions={[]}
        open={false}
        activeIndex={0}
        onOpenChange={noop}
        onActiveIndexChange={noop}
        onValueChange={noop}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText("Customer / Company Name *")).toBeTruthy();
    expect(screen.queryByText("Customer / Site Owner Name *")).toBeNull();
  });

  it("hides the built-in label when a parent field already provides one", () => {
    render(
      <CustomerNameSuggest
        hideLabel
        value=""
        suggestions={[]}
        open={false}
        activeIndex={0}
        onOpenChange={noop}
        onActiveIndexChange={noop}
        onValueChange={noop}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.queryByText("Customer / Company Name *")).toBeNull();
  });
});
