/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach } from "vitest";
import {
  PlaneOwnershipIndicator,
  planeOwnershipSummary,
  resolvePlaneOwnership,
} from "@/components/common/PlaneOwnershipIndicator";

afterEach(() => cleanup());

describe("resolvePlaneOwnership", () => {
  it("uses catalog editions when present", () => {
    const owns = resolvePlaneOwnership("ims", {
      catalog: [
        {
          toolId: "ims",
          editions: {
            saas: { held: true, until: null },
            onprem: { held: true, until: "2027-01-01T00:00:00Z" },
          },
        },
      ],
    });
    expect(owns.saas.held).toBe(true);
    expect(owns.onprem.held).toBe(true);
    expect(planeOwnershipSummary(owns)).toBe("SaaS + On-Premise");
  });

  it("defaults On-Prem host licensed tools to On-Premise hold", () => {
    const owns = resolvePlaneOwnership("invoice", {
      onPremHost: true,
      licensedHere: true,
    });
    expect(owns.saas.held).toBe(false);
    expect(owns.onprem.held).toBe(true);
  });

  it("defaults SaaS licensed tools to Cloud hold", () => {
    const owns = resolvePlaneOwnership("invoice", {
      onPremHost: false,
      licensedHere: true,
    });
    expect(owns.saas.held).toBe(true);
    expect(owns.onprem.held).toBe(false);
  });
});

describe("PlaneOwnershipIndicator", () => {
  it("renders green chips for held planes without a redundant Both pill", () => {
    render(
      <PlaneOwnershipIndicator
        ownership={{
          saas: { held: true, until: null },
          onprem: { held: true, until: null },
        }}
        variant="chips"
      />,
    );
    expect(screen.getByText("SaaS").className).toMatch(/is-on/);
    expect(screen.getByText("On-Prem").className).toMatch(/is-on/);
    expect(screen.queryByText("Both")).toBeNull();
  });

  it("hides when empty and hideWhenEmpty", () => {
    const { container } = render(
      <PlaneOwnershipIndicator
        ownership={{ saas: { held: false, until: null }, onprem: { held: false, until: null } }}
        hideWhenEmpty
      />,
    );
    expect(container.firstChild).toBeNull();
  });
});
