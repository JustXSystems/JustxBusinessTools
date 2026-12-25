/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { HostColorSchemeSwitch } from "@/components/theme/HostColorSchemeToggle";
import { followHostDefaultColorScheme, setHostDefaultTokens } from "@/lib/host-color-scheme";
import { JUSTX_BOS_LIGHT } from "@/lib/theme";

afterEach(() => {
  cleanup();
  localStorage.clear();
  followHostDefaultColorScheme();
  setHostDefaultTokens(JUSTX_BOS_LIGHT);
});

describe("HostColorSchemeSwitch", () => {
  it("lets anyone switch Light and Dark from the public control", () => {
    setHostDefaultTokens(JUSTX_BOS_LIGHT);
    render(<HostColorSchemeSwitch />);
    expect(screen.getByRole("radiogroup", { name: "Color theme" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(document.documentElement.dataset.scheme).toBe("dark");
    fireEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(document.documentElement.dataset.scheme).toBe("light");
  });
});
