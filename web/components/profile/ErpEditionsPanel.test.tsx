/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ErpEditionsPanel, erpOptionHref } from "@/components/profile/ErpEditionsPanel";
import type { SubscriptionInfo } from "@/lib/types/subscription";

const unlock = vi.fn(async (_toolId: string) => ({ ok: true, created: true }));
const refresh = vi.fn(async () => undefined);
let subscription: Partial<SubscriptionInfo> | null = null;

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/common/ToastProvider", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("@/hooks/useSubscription", () => ({ useSubscription: () => ({ subscription, refresh }) }));
vi.mock("@/lib/api", () => ({ unlockErpOnPrem: (id: string) => unlock(id) }));

afterEach(() => {
  cleanup();
  subscription = null;
  vi.clearAllMocks();
});

const hold = (held: boolean, until: string | null = null) => ({ held, until });
const catalogWith = (saas: boolean, onprem: boolean) =>
  ({
    catalog: [
      {
        toolId: "imsdealer",
        name: "Inventory Management System",
        erp: { product: "ims", saas: hold(saas), onprem: hold(onprem) },
      },
      { toolId: "invoice", name: "Invoice" },
    ],
  }) as unknown as Partial<SubscriptionInfo>;

describe("ErpEditionsPanel (profile → My Tools)", () => {
  it("is always there, even when nothing is licensed, and offers every way to license", () => {
    subscription = catalogWith(false, false);
    render(<ErpEditionsPanel canManage />);
    expect(screen.getByText("Inventory Management System")).toBeInTheDocument();
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/subscription?add=imsdealer&erp=saas");
    expect(hrefs).toContain("/subscription?add=imsdealer&erp=onprem");
    expect(hrefs).toContain("/subscription?add=imsdealer&erp=both");
  });

  it("Cloud SaaS held: unlocks On-Premise in one click", async () => {
    subscription = catalogWith(true, false);
    render(<ErpEditionsPanel canManage />);
    fireEvent.click(screen.getByRole("button", { name: "Unlock On-Premise" }));
    await waitFor(() => expect(unlock).toHaveBeenCalledWith("imsdealer"));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("On-Premise only: offers hybrid Cloud SaaS (mode saas) and the install kit", () => {
    subscription = catalogWith(false, true);
    render(<ErpEditionsPanel canManage />);
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/subscription?add=imsdealer&erp=saas");
    expect(hrefs).toContain("/install-kit");
  });

  it("members who cannot manage billing see the options disabled with a reason", () => {
    subscription = catalogWith(true, false);
    render(<ErpEditionsPanel canManage={false} />);
    expect(screen.getByRole("button", { name: "Unlock On-Premise" })).toBeDisabled();
    expect(screen.getByText(/Only Owners or Admins/)).toBeInTheDocument();
  });

  it("renders nothing when the catalog has no ERP product", () => {
    subscription = { catalog: [{ toolId: "invoice", name: "Invoice" }] } as unknown as Partial<SubscriptionInfo>;
    const { container } = render(<ErpEditionsPanel canManage />);
    expect(container.firstChild).toBeNull();
  });

  it("builds Tool Market deep links per option", () => {
    expect(erpOptionHref("bos", "buy_onprem")).toBe("/subscription?add=bos&erp=onprem");
    expect(erpOptionHref("bos", "add_saas")).toBe("/subscription?add=bos&erp=saas");
  });
});
