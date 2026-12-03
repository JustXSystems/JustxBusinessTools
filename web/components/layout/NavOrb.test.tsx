/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { NavLauncherStyle } from "@/lib/nav-launcher";

const push = vi.fn();
const setAttachment = vi.fn();
const updateFloatDrag = vi.fn();
const logout = vi.fn();
let launcher: { style: NavLauncherStyle; companyLogo: string | null } = { style: "ring", companyLogo: null };

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/config/ConfigProvider", () => ({ useNavLauncher: () => launcher }));
vi.mock("@/components/layout/NavIcon", () => ({ NavIcon: ({ id }: { id: string }) => <i data-icon={id} /> }));
vi.mock("@/components/layout/SidebarLayoutProvider", () => ({
  useSidebarLayout: () => ({
    floatX: 18,
    floatY: 96,
    setAttachment,
    beginFloatDrag: vi.fn(),
    updateFloatDrag,
    endFloatDrag: vi.fn(),
  }),
}));
vi.mock("@/components/layout/useOperatorNav", () => ({
  useOperatorNav: () => ({
    sections: [
      {
        id: "workspace",
        label: "Workspace",
        items: [
          { href: "/", label: "Home", icon: "home", active: true },
          { href: "/subscription", label: "Tool Market", icon: "subscription", active: false },
        ],
      },
      { id: "account", label: "Account", items: [{ href: "/profile", label: "Business Profile", icon: "profile", active: false }] },
    ],
    planLabel: "3 tools",
    user: { name: "Asha Rao", email: "asha@zigma.in" },
    role: "owner",
    organizationName: "Zigma Technologies",
    logout,
  }),
}));

import { NavOrb } from "@/components/layout/NavOrb";

const orb = () => screen.getByRole("button", { name: /navigation/i, expanded: false }) as HTMLElement;
function click(el: HTMLElement) {
  fireEvent.pointerDown(el, { button: 0, clientX: 40, clientY: 120 });
  fireEvent.pointerUp(window, { clientX: 40, clientY: 120 });
}

beforeEach(() => {
  launcher = { style: "ring", companyLogo: null };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("NavOrb (minimized navigation)", () => {
  it("shows the configured launcher and opens the command panel on click", () => {
    const { container } = render(<NavOrb />);
    expect(container.querySelector(".nx-orb-mark.is-ring")).toBeTruthy();
    click(orb());
    expect(screen.getByRole("dialog", { name: "Navigation" })).toBeTruthy();
    expect(screen.getByText("Zigma Technologies")).toBeTruthy();
    expect(screen.getByText("3 tools")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Tool Market/ }).getAttribute("href")).toBe("/subscription");
  });

  it("filters pages as you type and opens the first match on Enter", () => {
    render(<NavOrb />);
    click(orb());
    const search = screen.getByRole("searchbox", { name: "Search pages" });
    fireEvent.change(search, { target: { value: "prof" } });
    expect(screen.queryByRole("link", { name: /Tool Market/ })).toBeNull();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(push).toHaveBeenCalledWith("/profile");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes on Escape and toggles with Ctrl + /", () => {
    render(<NavOrb />);
    act(() => {
      fireEvent.keyDown(window, { key: "/", ctrlKey: true });
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("dragging moves the launcher instead of opening it", () => {
    render(<NavOrb />);
    fireEvent.pointerDown(orb(), { button: 0, clientX: 40, clientY: 120 });
    fireEvent.pointerMove(window, { clientX: 90, clientY: 200 });
    fireEvent.pointerUp(window, { clientX: 90, clientY: 200 });
    expect(updateFloatDrag).toHaveBeenCalledWith(90, 200);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("can dock the menu back as a sidebar, or log out", () => {
    render(<NavOrb />);
    click(orb());
    fireEvent.click(screen.getByRole("button", { name: "Dock as sidebar" }));
    expect(setAttachment).toHaveBeenCalledWith("edge");
    click(orb());
    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(logout).toHaveBeenCalled();
  });

  it("breathing logo style shows the company logo", () => {
    launcher = { style: "logo", companyLogo: "/api/files/logos/zigma.png" };
    const { container } = render(<NavOrb />);
    expect(container.querySelector(".nx-orb > .nx-orb-mark.is-logo .nx-orb-logo")?.getAttribute("src")).toContain(
      "/api/files/logos/zigma.png",
    );
  });
});
