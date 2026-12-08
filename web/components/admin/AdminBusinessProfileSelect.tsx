"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { SelectField } from "@/components/admin/ui/AdminFields";

export type AdminBusinessProfileOption = {
  id: number;
  businessName: string;
  isDefault?: boolean;
  organizationId?: number;
  organizationName?: string | null;
};

/**
 * Explicit Business Profile picker for Admin Console.
 * Never uses the operator session profile — parent must pass a value, or leave empty
 * until the platform admin chooses one.
 */
export function AdminBusinessProfileSelect({
  value,
  onChange,
  options,
  required = false,
  label = "Business Profile",
  allowEmpty = true,
  emptyLabel = "Select a Business Profile…",
  full,
  disabled,
}: {
  value: number | null;
  onChange: (id: number | null) => void;
  /** When provided, skip network fetch (e.g. Tools already loaded profiles). */
  options?: AdminBusinessProfileOption[];
  required?: boolean;
  label?: string;
  allowEmpty?: boolean;
  emptyLabel?: string;
  full?: boolean;
  disabled?: boolean;
}) {
  const [fetched, setFetched] = useState<AdminBusinessProfileOption[]>([]);
  const [error, setError] = useState("");
  const controlled = options != null;
  const profiles = controlled ? options : fetched;

  useEffect(() => {
    if (controlled) return;
    let alive = true;
    api<{
      profiles?: Array<{
        id: number;
        businessName: string;
        isDefault?: boolean;
        organizationId?: number;
        organizationName?: string | null;
      }>;
    }>("/admin/skus")
      .then((data) => {
        if (!alive) return;
        setFetched(
          (data.profiles ?? []).map((p) => ({
            id: p.id,
            businessName: p.businessName,
            isDefault: Boolean(p.isDefault),
            organizationId: p.organizationId,
            organizationName: p.organizationName ?? null,
          })),
        );
        setError("");
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setFetched([]);
        setError(err instanceof Error ? err.message : "Failed to load Business Profiles");
      });
    return () => {
      alive = false;
    };
  }, [controlled]);

  return (
    <SelectField
      label={label}
      full={full}
      error={error || undefined}
      value={value ?? ""}
      required={required}
      disabled={disabled}
      onChange={(e) => {
        const v = Number(e.target.value);
        onChange(Number.isInteger(v) && v > 0 ? v : null);
      }}
    >
      {allowEmpty ? (
        <option value="">{profiles.length === 0 ? "No profiles" : emptyLabel}</option>
      ) : null}
      {profiles.map((p) => (
        <option key={p.id} value={p.id}>
          {p.organizationName ? `${p.organizationName} — ` : ""}
          {p.businessName}
          {p.isDefault ? " (default)" : ""}
        </option>
      ))}
    </SelectField>
  );
}
