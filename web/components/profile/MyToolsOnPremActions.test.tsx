/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MyToolsOnPremActions, orgHoldsOnPremLicense } from "@/components/profile/MyToolsOnPremActions";
import type { SubscriptionInfo } from "@/lib/types/subscription";

let subscription: Partial<SubscriptionInfo> | null = null;

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/subscription/SubscriptionProvider", () => ({
  useOptionalSubscriptionContext: () => ({ subscription }),
}));

afterEach(() => {
  cleanup();
  subscription = null;
});

const hold = (held: boolean) => ({ held, until: null });

describe("MyToolsOnPremActions", () => {
  it("hides Install kit when no On-Premise licence is held", () => {
    subscription = {
      catalog: [
        {
          toolId: "imsdealer",
          name: "IMS",
          editions: { saas: hold(true), onprem: hold(false) },
        },
      ],
    } as unknown as Partial<SubscriptionInfo>;
    const { container } = render(<MyToolsOnPremActions />);
    expect(container.firstChild).toBeNull();
  });

  it("shows one Install kit and Manage seats when any On-Premise licence is held", () => {
    subscription = {
      catalog: [
        {
          toolId: "invoice",
          name: "Invoice",
          editions: { saas: hold(true), onprem: hold(false) },
        },
        {
          toolId: "bos",
          name: "BOS",
          erp: { product: "bos", saas: hold(false), onprem: hold(true) },
        },
      ],
    } as unknown as Partial<SubscriptionInfo>;
    render(<MyToolsOnPremActions />);
    expect(screen.getByRole("link", { name: "Install kit" })).toHaveAttribute("href", "/install-kit");
    expect(screen.getByRole("link", { name: "Manage seats" })).toHaveAttribute(
      "href",
      "/subscription?tab=billing&section=install#onprem-licenses",
    );
    expect(screen.getAllByRole("link", { name: "Install kit" })).toHaveLength(1);
  });
});

describe("orgHoldsOnPremLicense", () => {
  it("detects On-Premise holds from editions or ERP holdings", () => {
    expect(
      orgHoldsOnPremLicense([
        { toolId: "invoice", editions: { saas: hold(true), onprem: hold(false) } },
      ]),
    ).toBe(false);
    expect(
      orgHoldsOnPremLicense([
        { toolId: "imsdealer", erp: { product: "ims", saas: hold(true), onprem: hold(true) } },
      ]),
    ).toBe(true);
  });
});
