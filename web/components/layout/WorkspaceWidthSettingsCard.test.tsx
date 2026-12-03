/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BosRoot, ToastProvider } from "@/components/bos";
import { WorkspaceWidthSettingsCard } from "./WorkspaceWidthSettingsCard";

const apiMock = vi.fn();
vi.mock("@/lib/api", () => ({ api: (...args: unknown[]) => apiMock(...args) }));

afterEach(() => {
  cleanup();
  apiMock.mockReset();
});

function setup(disabled = false) {
  return render(
    <BosRoot>
      <ToastProvider>
        <WorkspaceWidthSettingsCard disabled={disabled} />
      </ToastProvider>
    </BosRoot>,
  );
}

describe("WorkspaceWidthSettingsCard", () => {
  it("starts at Standard and saves the chosen width through the profile route", async () => {
    apiMock.mockResolvedValue({ pageLayout: { widthPct: 100 } });
    setup();
    expect(screen.getByTestId("workspace-width-label").textContent).toBe("Standard");

    const save = screen.getByRole("button", { name: /save page width/i }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /use full width/i }));
    expect(screen.getByTestId("workspace-width-label").textContent).toBe("Full width (100%)");
    expect(save.disabled).toBe(false);

    fireEvent.click(save);
    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));
    const [path, init] = apiMock.mock.calls[0] as [string, { method: string; body: string }];
    expect(path).toBe("/profile/page-layout");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ widthPct: 100 });
  });

  it("is read-only when the user cannot manage settings", () => {
    setup(true);
    expect((screen.getByRole("slider") as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /save page width/i })).toBeNull();
  });
});
