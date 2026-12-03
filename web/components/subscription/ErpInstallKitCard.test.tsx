/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ErpInstallKitCard } from "@/components/subscription/ErpInstallKitCard";
import type { GeneratedKitPayload, InstallerEligibility, OnPremProduct } from "@/lib/installer-kit-helpers";

const apiMock = vi.fn();
const showToast = vi.fn();
let canManage = true;

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: 1 } }) }));
vi.mock("@/components/branding/BrandingProvider", () => ({ usePlatformBranding: () => ({ branding: null }) }));
vi.mock("@/components/common/ToastProvider", () => ({ useToast: () => ({ showToast }) }));
vi.mock("@/lib/auth-access", () => ({ canManageBilling: () => canManage }));
vi.mock("@/lib/api", () => ({ api: (...a: unknown[]) => apiMock(...a) }));

function eligibility(products: OnPremProduct[]): InstallerEligibility {
  return {
    eligible: true,
    subscribedIms: products.includes("ims") || products.includes("suite"),
    subscribedBos: products.includes("bos") || products.includes("suite"),
    recommendedProduct: products[0],
    availableProducts: products,
    validUntil: null,
    organizationId: 1,
    organizationName: "Org",
    businessProfileId: 1,
    businessName: "Biz",
    gstin: null,
    existingOnPremLicenseCount: 0,
  };
}

function kit(product: OnPremProduct): GeneratedKitPayload {
  const t = product;
  return {
    tokenId: 1,
    token: `tok-${t}`,
    tokenPrefix: "jbt_inst_x",
    product,
    licenseId: 1,
    licenseKeyPrefix: `JBT-${product.toUpperCase()}-AAAA`,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    downloads: {
      windowsZip: `https://x/dl?platform=windows&token=${t}`,
      linuxZip: `https://x/dl?platform=linux&token=${t}`,
      macosZip: `https://x/dl?platform=macos&token=${t}`,
      windowsCmd: `WIN-CMD-${t}`,
      linuxCmd: `LINUX-CMD-${t}`,
      macosCmd: `MAC-CMD-${t}`,
    },
  };
}

function setup(products: OnPremProduct[]) {
  apiMock.mockImplementation(async (path: string, init?: { body?: string }) => {
    if (path.endsWith("/eligibility")) return { eligibility: eligibility(products), sessions: [] };
    if (path.endsWith("/generate")) return kit((JSON.parse(init?.body ?? "{}").product ?? "ims") as OnPremProduct);
    throw new Error(`unexpected ${path}`);
  });
  render(<ErpInstallKitCard fullPage />);
}

const generateCalls = () => apiMock.mock.calls.filter((c) => String(c[0]).endsWith("/generate"));
const click = (name: RegExp | string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  canManage = true;
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => undefined) } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ErpInstallKitCard selections", () => {
  it("defaults to the recommended edition (Suite) and the detected OS", async () => {
    setup(["suite", "ims", "bos"]);
    await screen.findByText(/ERP Edition to Deploy/);
    expect(screen.getByRole("button", { name: /IMS \+ BOS Suite/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^Windows/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("generates the 1-line command for the selected edition and OS", async () => {
    setup(["suite", "ims", "bos"]);
    await screen.findByText(/ERP Edition to Deploy/);
    click(/BOS Enterprise$/);
    click(/^Linux/);
    click("Generate 1-Line Terminal Auto-Install");
    await screen.findByText("LINUX-CMD-bos");
    expect(JSON.parse(generateCalls().at(-1)![1].body)).toEqual({ product: "bos" });
    expect(screen.getByText(/Linux Slim Kit Ready/)).toBeInTheDocument();
  });

  it("switching OS after generating swaps the command and zip link without regenerating", async () => {
    setup(["ims"]);
    await screen.findByRole("button", { name: /Generate 1-Line/ });
    click("Generate 1-Line Terminal Auto-Install");
    await screen.findByText("WIN-CMD-ims");
    const calls = generateCalls().length;
    click(/^macOS/);
    expect(screen.getByText("MAC-CMD-ims")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /macOS .ZIP Again/ })).toHaveAttribute(
      "href",
      "https://x/dl?platform=macos&token=ims",
    );
    expect(generateCalls().length).toBe(calls);
  });

  it("switching edition hides the old kit and asks to generate a new one", async () => {
    setup(["suite", "ims", "bos"]);
    await screen.findByText(/ERP Edition to Deploy/);
    click("Generate 1-Line Terminal Auto-Install");
    await screen.findByText("WIN-CMD-suite");
    click(/IMS Dealer ERP$/);
    expect(screen.queryByText("WIN-CMD-suite")).toBeNull();
    expect(screen.getByText(/previous kit was for IMS \+ BOS Suite/)).toBeInTheDocument();
    click("Generate 1-Line Terminal Auto-Install");
    await screen.findByText("WIN-CMD-ims");
  });

  it("Download button generates a kit and triggers the zip download for the chosen OS", async () => {
    setup(["bos"]);
    const clicked: string[] = [];
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clicked.push(this.href);
    };
    try {
      await screen.findByRole("button", { name: /Download Slim Windows Kit/ });
      click(/^Linux/);
      click(/Download Slim Linux Kit/);
      await waitFor(() => expect(clicked).toContain("https://x/dl?platform=linux&token=bos"));
      expect(await screen.findByText("LINUX-CMD-bos")).toBeInTheDocument();
    } finally {
      HTMLAnchorElement.prototype.click = orig;
    }
  });

  it("Copy 1-Line Command copies the command for the selected OS", async () => {
    setup(["ims"]);
    await screen.findByRole("button", { name: /Generate 1-Line/ });
    click(/^macOS/);
    click("Generate 1-Line Terminal Auto-Install");
    await screen.findByText("MAC-CMD-ims");
    click("Copy 1-Line Command");
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith("MAC-CMD-ims"));
  });

  it("shows the server error inline when generation fails", async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path.endsWith("/eligibility")) return { eligibility: eligibility(["ims"]), sessions: [] };
      throw new Error("Your current subscription does not include IMS.");
    });
    render(<ErpInstallKitCard fullPage />);
    await screen.findByRole("button", { name: /Generate 1-Line/ });
    click("Generate 1-Line Terminal Auto-Install");
    expect(await screen.findByRole("alert")).toHaveTextContent(/does not include IMS/);
  });

  it("disables generation for non Owner/Admin users", async () => {
    canManage = false;
    setup(["ims"]);
    const btn = await screen.findByRole("button", { name: /Generate 1-Line/ });
    expect(btn).toBeDisabled();
    expect(screen.getByRole("button", { name: /Download Slim/ })).toBeDisabled();
  });
});
