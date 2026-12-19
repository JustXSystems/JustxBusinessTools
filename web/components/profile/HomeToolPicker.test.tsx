/**
 * @vitest-environment jsdom
 */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HomeToolPicker } from "@/components/profile/HomeToolPicker";
import type { ToolDefinition } from "@/config/tools.config";

let mockConfig: { catalog?: Array<{ id: string; available: boolean }> } | null = null;
let mockSubscription: { catalog?: unknown[] } | null = null;
vi.mock("@/components/config/ConfigProvider", () => ({
  useOptionalPlatformConfig: () => ({ config: mockConfig }),
}));
vi.mock("@/components/subscription/SubscriptionProvider", () => ({
  useOptionalSubscriptionContext: () => ({ subscription: mockSubscription }),
}));
vi.mock("@/lib/deployment-mode", () => ({
  isOnPremDeployment: () => false,
}));
vi.mock("@/components/common/ToolIconMark", () => ({ ToolIconMark: () => null }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

afterEach(() => {
  cleanup();
  mockConfig = null;
  mockSubscription = null;
});

const LICENSED = new Set(["invoice", "gstcalc"]);
const isLicensed = (id: string) => LICENSED.has(id);

function Harness({
  initial = [] as string[],
  onOpenTool,
  onSelection,
  licensed = isLicensed,
}: {
  initial?: string[];
  onOpenTool?: (t: ToolDefinition) => void;
  onSelection?: (ids: string[]) => void;
  licensed?: (id: string) => boolean;
}) {
  const [ids, setIds] = useState(initial);
  return (
    <HomeToolPicker
      selectedIds={ids}
      onChange={(next) => {
        setIds(next);
        onSelection?.(next);
      }}
      isLicensed={licensed}
      onOpenTool={onOpenTool}
    />
  );
}

const chip = (name: RegExp) => screen.getByRole("button", { name });

describe("HomeToolPicker (profile Tools tab)", () => {
  it("lists only the licensed tools", () => {
    render(<Harness />);
    const names = screen.getAllByRole("button", { pressed: false }).map((b) => b.textContent);
    expect(names.length).toBe(LICENSED.size);
    expect(screen.queryByRole("button", { name: /quotation/i })).toBeNull();
  });

  it("toggles a tool with a single click", async () => {
    const user = userEvent.setup();
    const onSelection = vi.fn();
    render(<Harness onSelection={onSelection} />);
    const gst = screen.getAllByRole("button", { pressed: false })[0];
    await user.click(gst);
    expect(gst).toHaveAttribute("aria-pressed", "true");
    await user.click(gst);
    expect(gst).toHaveAttribute("aria-pressed", "false");
  });

  it("opens a tool on double-click without changing the selection", async () => {
    const user = userEvent.setup();
    const onOpenTool = vi.fn();
    render(<Harness initial={["invoice"]} onOpenTool={onOpenTool} />);
    const target = screen.getAllByRole("button", { pressed: true })[0];
    const other = screen.getAllByRole("button", { pressed: false })[0];

    await user.dblClick(other);
    expect(onOpenTool).toHaveBeenCalledTimes(1);
    expect(onOpenTool.mock.calls[0][0].name).toBe(other.querySelector(".home-tool-chip-name")?.textContent);
    expect(other).toHaveAttribute("aria-pressed", "false");

    await user.dblClick(target);
    expect(onOpenTool).toHaveBeenCalledTimes(2);
    expect(target).toHaveAttribute("aria-pressed", "true");
  });

  it("Select all / Clear act on the licensed list and keep hidden selections", async () => {
    const user = userEvent.setup();
    const onSelection = vi.fn();
    render(<Harness initial={["quotationv1"]} onSelection={onSelection} />);
    await user.click(chip(/select all/i));
    expect(onSelection.mock.lastCall?.[0].sort()).toEqual(["gstcalc", "invoice", "quotationv1"]);
    await user.click(chip(/clear/i));
    expect(onSelection.mock.lastCall?.[0]).toEqual(["quotationv1"]);
  });

  it("explains when nothing is licensed", () => {
    render(<Harness licensed={() => false} />);
    expect(screen.getByText(/no licensed tools yet/i)).toBeInTheDocument();
  });
});

describe("HomeToolPicker opt-in tools (IMS / BOS)", () => {
  it("lists licensed opt-in tools the admin enabled, pinned as always on Home", async () => {
    mockConfig = { catalog: [{ id: "imsdealer", available: true }, { id: "bos", available: true }] };
    const user = userEvent.setup();
    const onSelection = vi.fn();
    const licensed = (id: string) => ["invoice", "imsdealer"].includes(id);
    render(<Harness licensed={licensed} onSelection={onSelection} />);

    const ims = screen.getByRole("button", { name: /Inventory Management System|IMS/i });
    expect(ims).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Always on Home")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Business Operating System|^BOS$/i })).toBeNull(); // enabled but not licensed

    await user.click(ims); // pinned: a click does not change the selection
    expect(onSelection).not.toHaveBeenCalled();
    expect(ims).toHaveAttribute("aria-pressed", "true");
  });

  it("does not list licensed opt-in tools until Placement is Live", () => {
    mockConfig = { catalog: [] };
    render(<Harness licensed={(id) => id === "imsdealer" || id === "invoice"} />);
    expect(screen.queryByRole("button", { name: /Inventory Management System|IMS/i })).toBeNull();
  });

  it("keeps per-tool SaaS and On-Premise chips for available licences", () => {
    mockConfig = { catalog: [{ id: "imsdealer", available: true }] };
    mockSubscription = {
      catalog: [
        {
          toolId: "invoice",
          editions: { saas: { held: true, until: null }, onprem: { held: false, until: null } },
        },
        {
          toolId: "imsdealer",
          editions: { saas: { held: true, until: null }, onprem: { held: true, until: null } },
        },
      ],
    };
    render(<Harness licensed={(id) => id === "invoice" || id === "imsdealer"} />);

    const invoice = screen.getByRole("button", { name: /invoice/i });
    expect(invoice.querySelector(".plane-own-chip.is-on")?.textContent).toMatch(/SaaS/);
    expect(invoice.querySelectorAll(".plane-own-chip")).toHaveLength(2);
    expect(invoice.querySelectorAll(".plane-own-chip.is-on")).toHaveLength(1);

    const ims = screen.getByRole("button", { name: /Inventory Management System|IMS/i });
    expect(ims.querySelectorAll(".plane-own-chip.is-on")).toHaveLength(2);
    expect(ims.textContent).toMatch(/SaaS/);
    expect(ims.textContent).toMatch(/On-Prem/);
  });

  it("hides licensed tools when Placement is Hidden (admin settings are final)", () => {
    mockConfig = {
      catalog: [
        { id: "imsdealer", available: false },
        { id: "invoice", available: false },
      ],
    };
    render(<Harness licensed={(id) => id === "imsdealer" || id === "invoice"} />);
    expect(screen.queryByRole("button", { name: /Inventory Management System|IMS/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /invoice/i })).toBeNull();
  });
});
