/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/branding/BrandingProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/branding/BrandingProvider")>()),
  usePlatformBranding: () => ({ branding: { appName: "Justx ERP" } }),
}));
vi.mock("@/components/branding/PlatformBrandMark", () => ({ PlatformBrandMark: () => <span /> }));
vi.mock("@/components/layout/PoweredByFooter", () => ({ PoweredByFooter: () => null }));
vi.mock("@/components/layout/ApiHealthBanner", () => ({ ApiHealthBanner: () => null }));

import ResetPasswordPage from "@/app/login/reset/page";

type Call = { url: string; body: Record<string, unknown> };

function mockApi(handlers: Record<string, () => { status: number; json: unknown }>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = Object.keys(handlers).find((k) => String(url).endsWith(k));
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : {} });
      const out = key ? handlers[key]() : { status: 404, json: {} };
      return { ok: out.status >= 200 && out.status < 300, status: out.status, json: async () => out.json };
    }),
  );
  return calls;
}

describe("/login/reset", () => {
  beforeEach(() => {
    window.location.hash = "";
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("explains an incomplete link when the token is missing", async () => {
    mockApi({});
    render(<ResetPasswordPage />);
    expect(await screen.findByText(/This link can't be used/i)).toBeTruthy();
    expect(screen.getByText("Request a new link").getAttribute("href")).toBe("/login/forgot");
  });

  it("shows the expired state for a rejected link", async () => {
    window.location.hash = "#token=jbtpr_" + "a".repeat(30);
    mockApi({
      "/validate": () => ({ status: 410, json: { valid: false, code: "RESET_LINK_EXPIRED", error: "This reset link has expired. Request a new one." } }),
    });
    render(<ResetPasswordPage />);
    expect(await screen.findByText("This link has expired")).toBeTruthy();
  });

  it("walks through choosing a new password", async () => {
    const token = "jbtpr_" + "b".repeat(30);
    window.location.hash = `#token=${token}`;
    const calls = mockApi({
      "/validate": () => ({
        status: 200,
        json: { valid: true, email: "jo***@acme.test", expiresAt: new Date(Date.now() + 25 * 60_000).toISOString(), mfaRequired: false },
      }),
      "/confirm": () => ({ status: 200, json: { ok: true } }),
    });
    render(<ResetPasswordPage />);

    expect(await screen.findByText("jo***@acme.test")).toBeTruthy();
    const submit = screen.getByRole("button", { name: "Update password" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    const [pw, confirm] = Array.from(document.querySelectorAll("input"));
    fireEvent.change(pw!, { target: { value: "Blue Harbor 2026!" } });
    fireEvent.change(confirm!, { target: { value: "Blue Harbor 2026?" } });
    expect(screen.getByText("Passwords do not match yet.")).toBeTruthy();
    expect(submit.disabled).toBe(true);

    fireEvent.change(confirm!, { target: { value: "Blue Harbor 2026!" } });
    await waitFor(() => expect(submit.disabled).toBe(false));
    fireEvent.click(submit);

    expect(await screen.findByText("Password updated")).toBeTruthy();
    const confirmCall = calls.find((c) => c.url.endsWith("/confirm"))!;
    expect(confirmCall.body).toEqual({ token, password: "Blue Harbor 2026!" });
    expect(screen.getByText("Continue to sign in").getAttribute("href")).toBe("/login?reset=1");
  });

  it("asks for the authenticator code when the account uses MFA", async () => {
    window.location.hash = "#token=jbtpr_" + "c".repeat(30);
    mockApi({
      "/validate": () => ({
        status: 200,
        json: { valid: true, email: "mf***@acme.test", expiresAt: new Date(Date.now() + 25 * 60_000).toISOString(), mfaRequired: true },
      }),
    });
    render(<ResetPasswordPage />);
    expect(await screen.findByLabelText("Authenticator code")).toBeTruthy();
  });
});
