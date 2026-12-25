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
vi.mock("@/components/branding/BrandingProvider", () => ({
  usePlatformBranding: () => ({ branding: null }),
  DEFAULT_BRANDING: { logoUrl: "/icons/justx-logo.png", appName: "Justxsystems" },
  DEFAULT_POWERED_BY: { text: "Powered by Justxsystems", locked: true },
}));
vi.mock("@/components/common/ToastProvider", () => ({ useToast: () => ({ showToast }) }));
vi.mock("@/lib/auth-access", () => ({ canManageBilling: () => canManage }));
vi.mock("@/lib/api", () => ({ api: (...a: unknown[]) => apiMock(...a) }));

function eligibility(products: OnPremProduct[]): InstallerEligibility {
  return {
    eligible: true,
    subscribedIms: products.includes("ims") || products.includes("suite"),
    subscribedBos: products.includes("bos") || products.includes("suite"),
    hostPackageEligible: false,
    entitledPackageIds: [],
    entitledPackages: [],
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
  return {
    tokenId: 1,
    token: `tok-${product}`,
    tokenPrefix: "jbt_inst_x",
    product,
    licenseId: 1,
    licenseKeyPrefix: `JBT-${product.toUpperCase()}-AAAA`,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    downloads: {
      windowsZip: `https://x/dl?platform=windows&token=${product}`,
      linuxZip: `https://x/dl?platform=linux&token=${product}`,
      macosZip: `https://x/dl?platform=macos&token=${product}`,
      windowsCmd: `WIN-CMD-${product}`,
      linuxCmd: `LINUX-CMD-${product}`,
      macosCmd: `MAC-CMD-${product}`,
    },
  };
}

function setup(products: OnPremProduct[], props: Parameters<typeof ErpInstallKitCard>[0] = { fullPage: true }) {
  apiMock.mockImplementation(async (path: string, init?: { body?: string }) => {
    if (path.endsWith("/eligibility")) return { eligibility: eligibility(products), sessions: [] };
    if (path.endsWith("/generate")) return kit((JSON.parse(init?.body ?? "{}").product ?? "ims") as OnPremProduct);
    throw new Error(`unexpected ${path}`);
  });
  return render(<ErpInstallKitCard {...props} />);
}

const generateCalls = () => apiMock.mock.calls.filter((c) => String(c[0]).endsWith("/generate"));
const click = (name: RegExp | string) => fireEvent.click(screen.getByRole("button", { name }));
const pick = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
const radio = (name: string) => screen.getByRole("radio", { name });
const ready = () => screen.findByRole("radiogroup", { name: "Host profile" });

let downloaded: string[] = [];
const origAnchorClick = HTMLAnchorElement.prototype.click;

beforeEach(() => {
  canManage = true;
  downloaded = [];
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    downloaded.push(this.href);
  };
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => undefined) } });
});
afterEach(() => {
  HTMLAnchorElement.prototype.click = origAnchorClick;
  cleanup();
  vi.clearAllMocks();
});

describe("ErpInstallKitCard", () => {
  it("defaults to the recommended edition (Suite) and the detected OS, exactly one checked per group", async () => {
    setup(["suite", "ims", "bos"]);
    await ready();
    expect(radio("IMS + BOS Suite")).toHaveAttribute("aria-checked", "true");
    expect(radio("IMS Dealer ERP")).toHaveAttribute("aria-checked", "false");
    expect(radio("BOS Enterprise")).toHaveAttribute("aria-checked", "false");
    expect(radio("Windows")).toHaveAttribute("aria-checked", "true");
    expect(screen.getAllByText("Selected")).toHaveLength(2);
  });

  it("selecting a card moves the checked state and the summary", async () => {
    setup(["suite", "ims", "bos"]);
    await ready();
    pick("BOS Enterprise");
    pick("Linux");
    expect(radio("BOS Enterprise")).toHaveAttribute("aria-checked", "true");
    expect(radio("IMS + BOS Suite")).toHaveAttribute("aria-checked", "false");
    expect(radio("Linux")).toHaveAttribute("aria-checked", "true");
    expect(radio("Windows")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(/You're installing/).parentElement).toHaveTextContent(/BOS Enterprise.*on.*Linux/);
  });

  it("shows the edition card even when the plan has a single edition", async () => {
    setup(["ims"]);
    await ready();
    expect(radio("IMS Dealer ERP")).toHaveAttribute("aria-checked", "true");
  });

  it("generates the command for the selected edition and OS", async () => {
    setup(["suite", "ims", "bos"]);
    await ready();
    pick("BOS Enterprise");
    pick("Linux");
    click("Generate Linux command →");
    await screen.findByText("LINUX-CMD-bos");
    expect(JSON.parse(generateCalls().at(-1)![1].body)).toEqual({ product: "bos" });
  });

  it("switching OS after generating swaps command and download without regenerating", async () => {
    setup(["ims"]);
    await ready();
    click("Generate Windows command →");
    await screen.findByText("WIN-CMD-ims");
    pick("macOS");
    expect(screen.getByText("MAC-CMD-ims")).toBeInTheDocument();
    click("Download macOS kit again →");
    expect(downloaded).toContain("https://x/dl?platform=macos&token=ims");
    expect(generateCalls()).toHaveLength(1);
  });

  it("switching edition hides the old kit and asks to generate a new one", async () => {
    setup(["suite", "ims", "bos"]);
    await ready();
    click("Generate Windows command →");
    await screen.findByText("WIN-CMD-suite");
    pick("IMS Dealer ERP");
    expect(screen.queryByText("WIN-CMD-suite")).toBeNull();
    expect(screen.getByText(/previous kit was for IMS \+ BOS Suite/)).toBeInTheDocument();
    click("Generate Windows command →");
    await screen.findByText("WIN-CMD-ims");
  });

  it("Download generates a kit and downloads the zip for the chosen OS", async () => {
    setup(["bos"]);
    await ready();
    pick("Linux");
    click("Download Linux kit (.zip) →");
    await waitFor(() => expect(downloaded).toContain("https://x/dl?platform=linux&token=bos"));
    expect(await screen.findByText("LINUX-CMD-bos")).toBeInTheDocument();
  });

  it("Copy copies the command for the selected OS", async () => {
    setup(["ims"]);
    await ready();
    pick("macOS");
    click("Generate macOS command →");
    await screen.findByText("MAC-CMD-ims");
    click("Copy macOS command →");
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith("MAC-CMD-ims"));
    expect(await screen.findByRole("button", { name: "Copied ✓" })).toBeInTheDocument();
  });

  it("Generate a fresh kit issues a new token", async () => {
    setup(["ims"]);
    await ready();
    click("Generate Windows command →");
    await screen.findByText("WIN-CMD-ims");
    click("Generate a fresh kit →");
    await waitFor(() => expect(generateCalls()).toHaveLength(2));
  });

  it("requestedProduct (hero Deploy buttons) preselects that edition", async () => {
    const view = setup(["suite", "ims", "bos"]);
    await ready();
    view.rerender(<ErpInstallKitCard fullPage requestedProduct={{ product: "bos", nonce: 1 }} />);
    await waitFor(() => expect(radio("BOS Enterprise")).toHaveAttribute("aria-checked", "true"));
  });

  it("shows the server error inline when generation fails", async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path.endsWith("/eligibility")) return { eligibility: eligibility(["ims"]), sessions: [] };
      throw new Error("Your current subscription does not include IMS.");
    });
    render(<ErpInstallKitCard fullPage />);
    await ready();
    click("Generate Windows command →");
    expect(await screen.findByRole("alert")).toHaveTextContent(/does not include IMS/);
  });

  it("disables generation for non Owner/Admin users and explains why", async () => {
    canManage = false;
    setup(["ims"]);
    await ready();
    expect(screen.getByRole("button", { name: "Generate Windows command →" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Download Windows kit (.zip) →" })).toBeDisabled();
    expect(screen.getByText(/Only an organization Owner or Admin/)).toBeInTheDocument();
  });

  it("not subscribed: offers a Tool Market button", async () => {
    apiMock.mockImplementation(async () => ({
      eligibility: { ...eligibility([]), eligible: false, recommendedProduct: null },
      sessions: [],
    }));
    render(<ErpInstallKitCard fullPage />);
    expect(await screen.findByRole("link", { name: "Open Tool Market →" })).toHaveAttribute("href", "/subscription");
  });

  it("package-only entitlements show Justx Host and included chips", async () => {
    apiMock.mockImplementation(async () => ({
      eligibility: {
        ...eligibility(["ims"]),
        subscribedIms: false,
        subscribedBos: false,
        hostPackageEligible: true,
        entitledPackageIds: ["quotationv1", "invoice"],
        entitledPackages: [
          { toolId: "quotationv1", name: "Quotation", category: "Sales", icon: "/icons/justx-logo.png" },
          { toolId: "invoice", name: "Invoice", category: "Sales", icon: "/icons/justx-logo.png" },
        ],
      },
      sessions: [],
    }));
    render(<ErpInstallKitCard fullPage />);
    await ready();
    expect(radio("Justx Host")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Included on this Host")).toBeInTheDocument();
    expect(screen.getByText("Quotation")).toBeInTheDocument();
    expect(screen.getByText("Invoice")).toBeInTheDocument();
  });
});
