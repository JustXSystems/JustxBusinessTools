/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const setAttachment = vi.fn();
let layout = { mode: "normal", density: "normal", floatHorizontal: false };

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/config/ConfigProvider", () => ({ useNavLauncher: () => ({ style: "ring", companyLogo: null }) }));
vi.mock("@/components/branding/PlatformBrandMark", () => ({ PlatformBrandMark: () => <span data-testid="brand" /> }));
vi.mock("@/components/layout/BranchSwitcher", () => ({ BranchSwitcher: () => null }));
vi.mock("@/components/layout/SidebarResizeHandle", () => ({ SidebarResizeHandle: () => null }));
vi.mock("@/components/layout/FloatingNavDock", () => ({ FloatingNavDock: () => <div data-testid="legacy-dock" /> }));
vi.mock("@/components/layout/NavOrb", () => ({ NavOrb: () => <div data-testid="nav-orb" /> }));
vi.mock("@/components/layout/NavIcon", () => ({ NavIcon: ({ id }: { id: string }) => <i data-icon={id} /> }));
vi.mock("@/components/layout/SidebarLayoutProvider", () => ({
  useSidebarLayout: () => ({ ...layout, setAttachment }),
}));
vi.mock("@/components/layout/useOperatorNav", () => ({
  useOperatorNav: () => ({
    sections: [
      { id: "workspace", label: "Workspace", items: [{ href: "/", label: "Home", icon: "home", active: true }] },
      { id: "admin", label: "Administration", items: [{ href: "/admin", label: "Admin Console", icon: "admin", active: false }] },
    ],
    planLabel: "Freemium",
    user: { name: "Asha Rao", email: "asha@zigma.in" },
    role: "owner",
    organizationName: "Zigma Technologies",
    logout: vi.fn(),
  }),
}));

import { DesktopSidebar } from "@/components/layout/DesktopSidebar";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  layout = { mode: "normal", density: "normal", floatHorizontal: false };
});

describe("DesktopSidebar", () => {
  it("expanded: grouped pages with the active one marked, org + plan in the header", () => {
    render(<DesktopSidebar />);
    expect(screen.getByText("Zigma Technologies")).toBeTruthy();
    expect(screen.getByText("Freemium")).toBeTruthy();
    expect(screen.getByText("Administration")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Home/ }).getAttribute("aria-current")).toBe("page");
  });

  it("Minimize hands the page the full screen (switches to the floating launcher)", () => {
    render(<DesktopSidebar />);
    fireEvent.click(screen.getByRole("button", { name: "Minimize navigation" }));
    expect(setAttachment).toHaveBeenCalledWith("floating");
  });

  it("Ctrl + / minimizes too", () => {
    render(<DesktopSidebar />);
    act(() => {
      fireEvent.keyDown(window, { key: "/", ctrlKey: true });
    });
    expect(setAttachment).toHaveBeenCalledWith("floating");
  });

  it("minimized: renders only the launcher (no sidebar column)", () => {
    layout = { mode: "floating", density: "normal", floatHorizontal: false };
    render(<DesktopSidebar />);
    expect(screen.getByTestId("nav-orb")).toBeTruthy();
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("short-height landscape phones keep the horizontal dock", () => {
    layout = { mode: "floating", density: "normal", floatHorizontal: true };
    render(<DesktopSidebar />);
    expect(screen.getByTestId("legacy-dock")).toBeTruthy();
  });
});
