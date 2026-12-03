/**
 * Configurable right-side operator card in the Home page hero (Business Profile → Brand & UI).
 * Each field can be independently selected or hidden, or the whole card can be switched off.
 */

export const HOME_HERO_CARD_FIELDS = [
  "avatar",
  "name",
  "role",
  "email",
  "phone",
  "organization",
  "branch",
  "gstin",
  "plan",
  "today",
  "quickLinks",
] as const;

export type HomeHeroCardField = (typeof HOME_HERO_CARD_FIELDS)[number];

export type HomeHeroCardFieldsMap = Record<HomeHeroCardField, boolean>;

export type HomeHeroCardSettings = {
  visible: boolean;
  fields: HomeHeroCardFieldsMap;
};

export type HomeHeroCardFieldGroup = "identity" | "contact" | "workspace" | "extras";

export type HomeHeroCardFieldMeta = {
  id: HomeHeroCardField;
  label: string;
  hint: string;
  group: HomeHeroCardFieldGroup;
};

export const HOME_HERO_CARD_GROUPS: ReadonlyArray<{
  id: HomeHeroCardFieldGroup;
  label: string;
}> = [
  { id: "identity", label: "Signed-in user" },
  { id: "contact", label: "Contact details" },
  { id: "workspace", label: "Workspace & plan" },
  { id: "extras", label: "Date & shortcuts" },
];

export const HOME_HERO_CARD_FIELD_META: readonly HomeHeroCardFieldMeta[] = [
  {
    id: "avatar",
    label: "Avatar & status",
    hint: "Initials badge with active session indicator",
    group: "identity",
  },
  {
    id: "name",
    label: "Full name",
    hint: "Logged-in operator's display name",
    group: "identity",
  },
  {
    id: "role",
    label: "Role badge",
    hint: "Owner, Admin, Staff, Viewer, or Platform Admin",
    group: "identity",
  },
  {
    id: "email",
    label: "Email address",
    hint: "Signed-in user's email",
    group: "contact",
  },
  {
    id: "phone",
    label: "Phone number",
    hint: "Signed-in user's phone (hidden when blank)",
    group: "contact",
  },
  {
    id: "organization",
    label: "Organization / Business",
    hint: "Active company or workspace name",
    group: "workspace",
  },
  {
    id: "branch",
    label: "Active branch",
    hint: "Current branch name and total branch count",
    group: "workspace",
  },
  {
    id: "gstin",
    label: "Business GSTIN",
    hint: "GSTIN with one-click copy (hidden when blank)",
    group: "workspace",
  },
  {
    id: "plan",
    label: "Plan & licenses",
    hint: "Active licensed tools count or plan tier",
    group: "workspace",
  },
  {
    id: "today",
    label: "Today's date",
    hint: "Compact weekday & calendar date chip",
    group: "extras",
  },
  {
    id: "quickLinks",
    label: "Quick action links",
    hint: "Shortcuts to Profile and Tool Market",
    group: "extras",
  },
];

export const DEFAULT_HOME_HERO_CARD_FIELDS: HomeHeroCardFieldsMap = {
  avatar: true,
  name: true,
  role: true,
  email: true,
  phone: true,
  organization: true,
  branch: true,
  gstin: true,
  plan: true,
  today: true,
  quickLinks: true,
};

export const DEFAULT_HOME_HERO_CARD_SETTINGS: HomeHeroCardSettings = {
  visible: true,
  fields: { ...DEFAULT_HOME_HERO_CARD_FIELDS },
};

export function normalizeHomeHeroCardSettings(
  input?: Partial<{ visible: unknown; fields: unknown }> | null,
): HomeHeroCardSettings {
  const visible =
    typeof input?.visible === "boolean" ? input.visible : DEFAULT_HOME_HERO_CARD_SETTINGS.visible;
  const rawFields =
    input?.fields && typeof input.fields === "object" && !Array.isArray(input.fields)
      ? (input.fields as Record<string, unknown>)
      : null;

  const fields = { ...DEFAULT_HOME_HERO_CARD_FIELDS };
  if (rawFields) {
    for (const key of HOME_HERO_CARD_FIELDS) {
      if (typeof rawFields[key] === "boolean") {
        fields[key] = rawFields[key] as boolean;
      }
    }
  }
  return { visible, fields };
}

export function countEnabledHeroFields(settings: HomeHeroCardSettings): number {
  return HOME_HERO_CARD_FIELDS.reduce((n, key) => (settings.fields[key] ? n + 1 : n), 0);
}

export function hasVisibleHeroCard(settings: HomeHeroCardSettings): boolean {
  return settings.visible && countEnabledHeroFields(settings) > 0;
}

export function formatRoleLabel(
  role: string | null | undefined,
  opts?: { isPlatformAdmin?: boolean; actAsRole?: string | null },
): string {
  if (opts?.isPlatformAdmin) {
    return opts.actAsRole ? `Acting as ${capitalize(opts.actAsRole)}` : "Platform Admin";
  }
  if (!role) return "";
  return capitalize(role);
}

function capitalize(s: string): string {
  const t = s.trim();
  return t ? t[0].toUpperCase() + t.slice(1).toLowerCase() : "";
}

export function userInitials(name: string | null | undefined, email: string | null | undefined): string {
  const raw = (name || email || "?").trim();
  const parts = raw.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return raw.slice(0, 2).toUpperCase();
}
