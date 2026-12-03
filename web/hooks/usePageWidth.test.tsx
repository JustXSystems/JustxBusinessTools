/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { usePageWidth } from "@/hooks/usePageWidth";

function Probe({ pct }: { pct: number | null }) {
  usePageWidth(pct);
  return null;
}

const root = () => document.documentElement;

afterEach(() => {
  cleanup();
});

describe("usePageWidth", () => {
  it("publishes the width on <html> while the app is mounted and clears it on leave", () => {
    const { unmount } = render(<Probe pct={70} />);
    expect(root().style.getPropertyValue("--page-width-pct")).toBe("70");
    expect(root().getAttribute("data-page-width")).toBe("custom");
    unmount();
    expect(root().style.getPropertyValue("--page-width-pct")).toBe("");
    expect(root().hasAttribute("data-page-width")).toBe(false);
  });

  it("changes nothing at the standard width (0) or when unset", () => {
    render(<Probe pct={0} />);
    expect(root().hasAttribute("data-page-width")).toBe(false);
    cleanup();
    render(<Probe pct={null} />);
    expect(root().hasAttribute("data-page-width")).toBe(false);
  });

  it("follows slider changes", () => {
    const { rerender } = render(<Probe pct={20} />);
    rerender(<Probe pct={100} />);
    expect(root().style.getPropertyValue("--page-width-pct")).toBe("100");
    rerender(<Probe pct={0} />);
    expect(root().hasAttribute("data-page-width")).toBe(false);
  });
});
