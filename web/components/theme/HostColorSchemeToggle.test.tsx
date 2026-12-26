/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { HostColorSchemeSwitch, HostColorSchemeToggle } from "@/components/theme/HostColorSchemeToggle";
import { followHostDefaultColorScheme, setHostDefaultTokens } from "@/lib/host-color-scheme";
import { JUSTX_BOS_LIGHT } from "@/lib/theme";

afterEach(() => {
  cleanup();
  localStorage.clear();
  followHostDefaultColorScheme();
  setHostDefaultTokens(JUSTX_BOS_LIGHT);
});

describe("HostColorSchemeSwitch", () => {
  it("lets anyone switch Light and Dark from the compact public control", () => {
    setHostDefaultTokens(JUSTX_BOS_LIGHT);
    render(<HostColorSchemeSwitch />);
    expect(screen.getByRole("radiogroup", { name: "Color theme" })).toBeTruthy();
    expect(document.querySelector(".jbt-scheme-toggle.is-compact")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Light" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(document.documentElement.dataset.scheme).toBe("dark");
    expect(screen.getByRole("radio", { name: "Dark" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(document.documentElement.dataset.scheme).toBe("light");
  });
});

describe("HostColorSchemeToggle", () => {
  it("keeps Light and Dark labels available for settings", () => {
    render(<HostColorSchemeToggle />);
    expect(screen.getByText("Light")).toBeTruthy();
    expect(screen.getByText("Dark")).toBeTruthy();
  });
});
