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

function mockApi(
  opts: { emailEnabled: boolean; directResetEnabled?: boolean },
  request: { status?: number; body?: Record<string, unknown> } = {},
) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const requestStatus = request.status ?? 202;
  const requestBody = request.body ?? { ok: true, delivery: opts.emailEnabled ? "email" : "direct" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : {} });
      if (String(url).endsWith("/options")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            emailEnabled: opts.emailEnabled,
            directResetEnabled: opts.directResetEnabled ?? !opts.emailEnabled,
            ssoOnly: false,
          }),
        };
      }
      return { ok: requestStatus < 300, status: requestStatus, json: async () => requestBody };
    }),
  );
  return calls;
}

describe("/login/forgot", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("emails a link and shows the inbox state with a resend cooldown", async () => {
    const calls = mockApi({ emailEnabled: true });
    render(<ForgotPasswordPage />);
    const input = (await screen.findByPlaceholderText("EMP001 or you@company.com")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "jo@acme.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a reset link" }));

    expect(await screen.findByText("Check your inbox")).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith("/request"))?.body).toEqual({ email: "jo@acme.test" });
    expect((screen.getByRole("button", { name: /Resend available in/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("forwards to the reset page when SMTP is not configured", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    mockApi(
      { emailEnabled: false, directResetEnabled: true },
      { status: 202, body: { ok: true, delivery: "direct", resetPath: "/login/reset#token=jbtpr_testtoken" } },
    );
    render(<ForgotPasswordPage />);
    expect(await screen.findByRole("button", { name: "Continue to reset" })).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("EMP001 or you@company.com"), { target: { value: "jo@acme.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to reset" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/login/reset#token=jbtpr_testtoken"));
  });

  it("explains when a direct reset cannot start for that email", async () => {
    mockApi(
      { emailEnabled: false, directResetEnabled: true },
      { status: 202, body: { ok: true, delivery: "none" } },
    );
    render(<ForgotPasswordPage />);
    fireEvent.change(await screen.findByPlaceholderText("EMP001 or you@company.com"), { target: { value: "missing@acme.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to reset" }));
    expect(await screen.findByText("We could not start a reset")).toBeTruthy();
  });

  it("surfaces throttling instead of pretending success", async () => {
    mockApi({ emailEnabled: true }, { status: 429, body: { error: "Too many" } });
    render(<ForgotPasswordPage />);
    const input = await screen.findByPlaceholderText("EMP001 or you@company.com");
    fireEvent.change(input, { target: { value: "jo@acme.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a reset link" }));
    await waitFor(() => expect(screen.getByText(/Too many attempts/)).toBeTruthy());
  });
});
