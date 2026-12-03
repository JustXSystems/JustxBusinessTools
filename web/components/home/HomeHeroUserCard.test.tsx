/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HomeHeroUserCard } from "./HomeHeroUserCard";
import {
  DEFAULT_HOME_HERO_CARD_SETTINGS,
  HOME_HERO_CARD_FIELDS,
  type HomeHeroCardSettings,
} from "@/lib/home-hero-card";

const SAMPLE_USER = {
  name: "Santhosh HS",
  email: "santhosh@acme.in",
  phone: "+91 98765 43210",
  role: "owner" as const,
  organizationName: "Acme Corp",
  businessProfileId: 10,
  isPlatformAdmin: false,
  actAsRole: null,
  branches: [
    { id: 10, businessName: "Bengaluru HQ", gstin: "29ABCDE1234F1Z5", isDefault: true },
    { id: 11, businessName: "Mumbai Branch", gstin: null, isDefault: false },
  ],
};

afterEach(cleanup);

describe("HomeHeroUserCard", () => {
  it("renders all enabled user and workspace fields", () => {
    render(
      <HomeHeroUserCard
        settings={DEFAULT_HOME_HERO_CARD_SETTINGS}
        user={SAMPLE_USER}
        businessName="Acme Technologies"
        gstin="29ABCDE1234F1Z5"
        planLabel="3 tools"
      />,
    );

    expect(screen.getByText("Santhosh HS")).toBeTruthy();
    expect(screen.getByText("Owner")).toBeTruthy();
    expect(screen.getByText("santhosh@acme.in")).toBeTruthy();
    expect(screen.getByText("+91 98765 43210")).toBeTruthy();
    expect(screen.getByText("Acme Technologies")).toBeTruthy();
    expect(screen.getByText("Bengaluru HQ")).toBeTruthy();
    expect(screen.getByText("2 total")).toBeTruthy();
    expect(screen.getByText("29ABCDE1234F1Z5")).toBeTruthy();
    expect(screen.getByText("3 tools")).toBeTruthy();
    expect(screen.getByText("Profile & Settings")).toBeTruthy();
  });

  it("hides completely when visible is false", () => {
    const { container } = render(
      <HomeHeroUserCard
        settings={{ ...DEFAULT_HOME_HERO_CARD_SETTINGS, visible: false }}
        user={SAMPLE_USER}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("respects individual field toggles", () => {
    const custom: HomeHeroCardSettings = {
      visible: true,
      fields: {
        ...DEFAULT_HOME_HERO_CARD_SETTINGS.fields,
        phone: false,
        gstin: false,
        quickLinks: false,
      },
    };
    render(
      <HomeHeroUserCard
        settings={custom}
        user={SAMPLE_USER}
        businessName="Acme Technologies"
        gstin="29ABCDE1234F1Z5"
        planLabel="Freemium"
      />,
    );

    expect(screen.getByText("Santhosh HS")).toBeTruthy();
    expect(screen.getByText("santhosh@acme.in")).toBeTruthy();
    expect(screen.queryByText("+91 98765 43210")).toBeNull();
    expect(screen.queryByText("29ABCDE1234F1Z5")).toBeNull();
    expect(screen.queryByText("Profile & Settings")).toBeNull();
  });

  it("omits empty optional values and returns null if nothing enabled has a value", () => {
    const onlyGstin = Object.fromEntries(
      HOME_HERO_CARD_FIELDS.map((k) => [k, k === "gstin"]),
    ) as HomeHeroCardSettings["fields"];

    const { container } = render(
      <HomeHeroUserCard
        settings={{ visible: true, fields: onlyGstin }}
        user={{ ...SAMPLE_USER, branches: [{ id: 10, businessName: "HQ", gstin: null, isDefault: true }] }}
        gstin=""
      />,
    );
    expect(container.firstChild).toBeNull();
  });
});
