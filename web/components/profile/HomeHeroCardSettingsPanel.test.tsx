/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HomeHeroCardSettingsPanel } from "./HomeHeroCardSettingsPanel";
import { DEFAULT_HOME_HERO_CARD_SETTINGS } from "@/lib/home-hero-card";

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: {
      name: "Priya Rao",
      email: "priya@acme.in",
      phone: "+91 90000 11111",
      role: "admin",
      organizationName: "Acme Corp",
      businessProfileId: 1,
      branches: [{ id: 1, businessName: "HQ", gstin: "29ABCDE1234F1Z5", isDefault: true }],
    },
    isAdmin: true,
  }),
}));

afterEach(cleanup);

describe("HomeHeroCardSettingsPanel", () => {
  it("toggles master visibility", () => {
    const onChange = vi.fn();
    render(
      <HomeHeroCardSettingsPanel
        value={DEFAULT_HOME_HERO_CARD_SETTINGS}
        businessName="Acme Corp"
        gstin="29ABCDE1234F1Z5"
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByLabelText(/Show operator details card on Home hero/i));
    expect(onChange).toHaveBeenCalledWith({
      ...DEFAULT_HOME_HERO_CARD_SETTINGS,
      visible: false,
    });
  });

  it("toggles an individual field checkbox", () => {
    const onChange = vi.fn();
    render(
      <HomeHeroCardSettingsPanel
        value={DEFAULT_HOME_HERO_CARD_SETTINGS}
        businessName="Acme Corp"
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByLabelText(/Phone number/i));
    expect(onChange).toHaveBeenCalledWith({
      visible: true,
      fields: {
        ...DEFAULT_HOME_HERO_CARD_SETTINGS.fields,
        phone: false,
      },
    });
  });

  it("applies the Minimal preset", () => {
    const onChange = vi.fn();
    render(
      <HomeHeroCardSettingsPanel
        value={DEFAULT_HOME_HERO_CARD_SETTINGS}
        businessName="Acme Corp"
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Minimal" }));
    const next = onChange.mock.calls[0][0];
    expect(next.visible).toBe(true);
    expect(next.fields.name).toBe(true);
    expect(next.fields.email).toBe(true);
    expect(next.fields.gstin).toBe(false);
    expect(next.fields.quickLinks).toBe(false);
  });
});
