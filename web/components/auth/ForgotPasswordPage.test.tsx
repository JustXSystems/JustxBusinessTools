/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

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
vi.mock("@/lib/deployment-mode", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/deployment-mode")>()),
  isOnPremDeployment: () => true,
}));

import ForgotPasswordPage from "@/app/login/forgot/page";

function mockApi(emailEnabled: boolean, requestStatus = 202) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : {} });
      if (String(url).endsWith("/options")) {
        return { ok: true, status: 200, json: async () => ({ emailEnabled, ssoOnly: false }) };
      }
      return { ok: requestStatus < 300, status: requestStatus, json: async () => ({ ok: true }) };
    }),
  );
  return calls;
}

describe("/login/forgot", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("emails a link and shows the inbox state with a resend cooldown", async () => {
    const calls = mockApi(true);
    render(<ForgotPasswordPage />);
    const input = (await screen.findByPlaceholderText("you@company.com")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "jo@acme.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a reset link" }));

    expect(await screen.findByText("Check your inbox")).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith("/request"))?.body).toEqual({ email: "jo@acme.test" });
    expect((screen.getByRole("button", { name: /Resend available in/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("explains the admin and server-command routes when email is not configured", async () => {
    mockApi(false);
    render(<ForgotPasswordPage />);
    expect(await screen.findByText("Ask your administrator")).toBeTruthy();
    expect(screen.getByText(/npm run onprem:reset-password/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
  });

  it("surfaces throttling instead of pretending success", async () => {
    mockApi(true, 429);
    render(<ForgotPasswordPage />);
    const input = await screen.findByPlaceholderText("you@company.com");
    fireEvent.change(input, { target: { value: "jo@acme.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a reset link" }));
    await waitFor(() => expect(screen.getByText(/Too many attempts/)).toBeTruthy());
  });
});
