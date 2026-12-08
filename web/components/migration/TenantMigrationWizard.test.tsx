/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TenantMigrationWizard } from "./TenantMigrationWizard";

vi.mock("@/lib/tenant-migration", async () => {
  const actual = await vi.importActual<typeof import("@/lib/tenant-migration")>("@/lib/tenant-migration");
  return {
    ...actual,
    fetchMigrationPreflight: vi.fn(async (_surface: string, scope: string) => ({
      preflight: {
        tenantId: 1,
        scope,
        schemaFingerprint: "a".repeat(64),
        tableCounts: scope === "bos" ? { bos_employees: 4 } : { ims_items: 12 },
        totalRows: scope === "bos" ? 4 : 12,
        tableCount: 1,
        empty: false,
      },
    })),
  };
});

describe("TenantMigrationWizard", () => {
  it("supports SaaS→On-Prem export path with product scope choices", async () => {
    render(<TenantMigrationWizard surface="saas" />);
    expect(screen.getByText("Move ERP data")).toBeTruthy();
    expect(screen.getByText(/Export from Cloud SaaS/)).toBeTruthy();
    expect(screen.getByText(/Import into Cloud SaaS/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("IMS + BOS (Suite)")).toBeTruthy();
    expect(screen.getByText("IMS only")).toBeTruthy();
    expect(screen.getByText("BOS only")).toBeTruthy();
    fireEvent.click(screen.getByText("IMS only"));
    expect(await screen.findByText("12")).toBeTruthy();
  });

  it("On-Prem surface labels directions for the appliance", () => {
    render(<TenantMigrationWizard surface="onprem" />);
    expect(screen.getByText(/Export from On-Premise/)).toBeTruthy();
    expect(screen.getByText(/Import into On-Premise/)).toBeTruthy();
  });
});
