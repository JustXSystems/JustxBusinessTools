"use client";

import { DrPlaybookPanel } from "@/components/migration/DrPlaybookPanel";
import { TenantMigrationWizard } from "@/components/migration/TenantMigrationWizard";
import { ToolMigrationPanel } from "@/components/migration/ToolMigrationPanel";

type Props = {
  tenantId?: number;
};

/** On-Prem IT Admin → Data Migration tab. */
export function OnPremMigrationTab({ tenantId }: Props) {
  return (
    <div style={{ display: "grid", gap: 24 }}>
      <ToolMigrationPanel surface="onprem" initialToolId="quotationv1" />
      <TenantMigrationWizard surface="onprem" tenantId={tenantId} />
      <DrPlaybookPanel surface="onprem" />
    </div>
  );
}
