/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatBytesCompact, formatCountdown, shortSha, type OnPremUpdateStatus } from "@/lib/onprem-updates";

const mockAuthState = {
  user: {
    id: 1,
    email: "admin@corp.com",
    role: "admin",
    deploymentMode: "onprem",
    isOnPremAdmin: true,
  } as Record<string, unknown> | null,
};

const apiMock = vi.fn();

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => mockAuthState,
}));

vi.mock("@/lib/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

import { OnPremUpdateGuard } from "./OnPremUpdateGuard";

function makeStatus(overrides: Partial<OnPremUpdateStatus> = {}): OnPremUpdateStatus {
  return {
    current: { version: "2026.12.01-1111111", buildSha: "1111111222222", builtAt: "2026-12-01T00:00:00Z" },
    latest: {
      version: "2026.12.03-fedcba9",
      buildSha: "fedcba987654321",
      publishedAt: "2026-12-03T10:00:00Z",
      releaseNotes: "Automated on-prem updates & IMS dashboard upgrades",
      releaseNotesUrl: "https://example.com/notes",
      mandatory: false,
    },
    updateAvailable: true,
    phase: "available",
    updateDetectedAt: "2026-12-03T11:00:00Z",
    countdownEndsAt: null,
    countdownRemainingSec: null,
    countdownReason: null,
    postponedUntil: null,
    lastCheckedAt: "2026-12-03T12:00:00Z",
    lastAutoAttemptDate: null,
    nextDailyForceLabel: "Today at 23:00 (Asia/Kolkata)",
    policy: {
      autoCheckEnabled: true,
      checkIntervalMinutes: 30,
      autoForceDailyEnabled: true,
      dailyForceTime: "23:00",
      timezone: "Asia/Kolkata",
      countdownMinutes: 5,
      allowAdminPostponeMinutes: 60,
      autoBackupBeforeUpdate: true,
    },
    updater: {
      reachable: true,
      dockerReachable: true,
      dockerVersion: "27.3.1",
      composeFilePresent: true,
      project: "jbt",
      checkedAt: "2026-12-03T12:00:00Z",
      error: null,
    },
    activeJob: null,
    canManage: true,
    ...overrides,
  };
}

function mockStatusFetch(status: OnPremUpdateStatus) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(JSON.stringify(status), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
}

beforeEach(() => {
  apiMock.mockReset();
  mockAuthState.user = {
    id: 1,
    email: "admin@corp.com",
    role: "admin",
    deploymentMode: "onprem",
    isOnPremAdmin: true,
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("onprem-updates formatting helpers", () => {
  it("formats countdown, bytes, and SHAs cleanly", () => {
    expect(formatCountdown(305)).toBe("05:05");
    expect(formatCountdown(0)).toBe("00:00");
    expect(formatBytesCompact(50_000_000)).toBe("50.0 MB");
    expect(shortSha("fedcba987654321")).toBe("fedcba9");
  });
});

describe("OnPremUpdateGuard UI states", () => {
  it("renders nothing in SaaS mode", () => {
    mockAuthState.user = { id: 1, email: "user@saas.com", role: "admin", deploymentMode: "saas" };
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { container } = render(<OnPremUpdateGuard />);
    expect(container.firstChild).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("shows top HUD banner with Update & Restart button for On-Premise Admin when update is available", async () => {
    mockStatusFetch(makeStatus({ phase: "available" }));
    render(<OnPremUpdateGuard />);

    expect(await screen.findByText(/Update Available/i)).toBeTruthy();
    expect(screen.getByText(/v2026\.12\.03-fedcba9/i)).toBeTruthy();
    const updateBtn = screen.getByRole("button", { name: /Update & Restart/i });
    expect(updateBtn).toBeTruthy();

    // Clicking opens the confirmation modal
    fireEvent.click(updateBtn);
    expect(screen.getByText(/Update & Restart to v2026\.12\.03-fedcba9\?/i)).toBeTruthy();
  });

  it("hides admin Update & Restart button for regular users while showing daily auto-update schedule", async () => {
    mockAuthState.user = {
      id: 2,
      email: "staff@corp.com",
      role: "user",
      deploymentMode: "onprem",
      isOnPremAdmin: false,
    };
    mockStatusFetch(makeStatus({ phase: "available", canManage: false }));
    render(<OnPremUpdateGuard />);

    expect(await screen.findByText(/Auto-update:/i)).toBeTruthy();
    expect(screen.getByText(/Save work before scheduled restart/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Update & Restart/i })).toBeNull();
  });

  it("shows mandatory Save-Your-Work countdown modal and lets user minimize to ribbon while saving", async () => {
    const target = new Date(Date.now() + 180_000).toISOString();
    mockStatusFetch(
      makeStatus({
        phase: "countdown",
        countdownReason: "daily_auto",
        countdownEndsAt: target,
        countdownRemainingSec: 180,
      }),
    );
    render(<OnPremUpdateGuard />);

    expect(await screen.findByText(/Save Your Work Now — Restarting in/i)).toBeTruthy();
    expect(screen.getByText(/Daily Automated Update/i)).toBeTruthy();

    // Minimize while saving work -> modal closes, top alert ribbon stays visible
    fireEvent.click(screen.getByRole("button", { name: /I'm Saving My Work/i }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByText(/SAVE YOUR WORK — Auto-Update & Restart in/i)).toBeTruthy();

    // Expand back
    fireEvent.click(screen.getByRole("button", { name: /Show Countdown Details/i }));
    expect(screen.getByRole("alertdialog")).toBeTruthy();

    // Admin can postpone
    apiMock.mockResolvedValueOnce({ ok: true, status: makeStatus({ phase: "available" }) });
    fireEvent.click(screen.getByRole("button", { name: /Postpone 60 min/i }));
    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith("/onprem/admin/updates/postpone", {
        method: "POST",
        body: JSON.stringify({ minutes: 60 }),
      });
    });
  });

  it("renders mission-control upgrading overlay with live Docker pull progress and logs", async () => {
    mockStatusFetch(
      makeStatus({
        phase: "updating",
        activeJob: {
          id: "job_42",
          status: "running",
          stage: "pull",
          stageLabel: "Pull Latest Docker Images",
          progressPct: 54,
          pullProgress: { layersDone: 2, layersTotal: 4, bytes: 42_000_000 },
          targetVersion: "2026.12.03-fedcba9",
          targetSha: "fedcba987654321",
          backupFile: "jbt-pre-update.sql.gz",
          startedAt: new Date().toISOString(),
          finishedAt: null,
          error: null,
          rolledBack: false,
          logs: [{ at: new Date().toISOString(), level: "info", message: "Pulling ghcr.io/justx/api:latest" }],
        },
      }),
    );
    render(<OnPremUpdateGuard />);

    expect(await screen.findByText(/Upgrading to v2026\.12\.03-fedcba9/i)).toBeTruthy();
    expect(screen.getByLabelText(/Upgrade progress 54%/i)).toBeTruthy();

    // Toggle live console logs open and verify log line renders
    fireEvent.click(screen.getByRole("button", { name: /View Live Logs \(1\)/i }));
    expect(screen.getByText(/Pulling ghcr\.io\/justx\/api:latest/i)).toBeTruthy();
  });
});
