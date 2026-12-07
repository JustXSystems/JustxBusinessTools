"use client";

import { TenantMigrationWizard } from "@/components/migration/TenantMigrationWizard";

type Props = {
  tenantId?: number;
};

/** On-Prem IT Admin → Data Migration tab. */
export function OnPremMigrationTab({ tenantId }: Props) {
  return <TenantMigrationWizard surface="onprem" tenantId={tenantId} />;
}
