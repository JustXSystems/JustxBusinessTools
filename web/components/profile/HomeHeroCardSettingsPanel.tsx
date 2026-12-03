"use client";

import { useAuth } from "@/components/auth/AuthProvider";
import { HomeHeroUserCard } from "@/components/home/HomeHeroUserCard";
import {
  DEFAULT_HOME_HERO_CARD_SETTINGS,
  HOME_HERO_CARD_FIELD_META,
  HOME_HERO_CARD_FIELDS,
  HOME_HERO_CARD_GROUPS,
  normalizeHomeHeroCardSettings,
  type HomeHeroCardField,
  type HomeHeroCardFieldsMap,
  type HomeHeroCardSettings,
} from "@/lib/home-hero-card";

type Props = {
  value: HomeHeroCardSettings;
  businessName?: string | null;
  gstin?: string | null;
  disabled?: boolean;
  onChange: (next: HomeHeroCardSettings) => void;
};

const ESSENTIAL_FIELDS: readonly HomeHeroCardField[] = [
  "avatar",
  "name",
  "role",
  "email",
  "phone",
  "organization",
  "plan",
];

const MINIMAL_FIELDS: readonly HomeHeroCardField[] = ["avatar", "name", "role", "email"];

function presetFields(enabled: readonly HomeHeroCardField[]): HomeHeroCardFieldsMap {
  const set = new Set<HomeHeroCardField>(enabled);
  const out = {} as HomeHeroCardFieldsMap;
  for (const key of HOME_HERO_CARD_FIELDS) {
    out[key] = set.has(key);
  }
  return out;
}

export function HomeHeroCardSettingsPanel({
  value,
  businessName,
  gstin,
  disabled,
  onChange,
}: Props) {
  const { user, isAdmin } = useAuth();
  const current = normalizeHomeHeroCardSettings(value);

  const toggleVisible = () => {
    if (disabled) return;
    onChange({ ...current, visible: !current.visible });
  };

  const toggleField = (field: HomeHeroCardField) => {
    if (disabled) return;
    onChange({
      ...current,
      fields: {
        ...current.fields,
        [field]: !current.fields[field],
      },
    });
  };

  const applyPreset = (fields: HomeHeroCardFieldsMap) => {
    if (disabled) return;
    onChange({ visible: true, fields });
  };

  const previewUser = user ?? {
    name: "Alex Sharma",
    email: "alex@company.in",
    phone: "+91 98765 43210",
    role: "owner" as const,
    organizationName: businessName || "Your Company",
    businessProfileId: 1,
    isPlatformAdmin: false,
    actAsRole: null,
    branches: [
      { id: 1, businessName: businessName || "Head Office", gstin: gstin || null, isDefault: true },
    ],
  };

  return (
    <div className="hhc-settings">
      <p className="section-note">
        Choose whether to display the signed-in operator card on the right half of the Home page hero, and pick
        exactly which fields appear. Blank fields (such as an unset phone or GSTIN) are automatically hidden.
      </p>

      <div className="hhc-settings-bar">
        <label className="hhc-master-toggle">
          <input
            type="checkbox"
            checked={current.visible}
            disabled={disabled}
            onChange={toggleVisible}
          />
          <span>Show operator details card on Home hero</span>
        </label>

        <div className="hhc-preset-row" role="group" aria-label="Quick field presets">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={disabled}
            onClick={() => applyPreset({ ...DEFAULT_HOME_HERO_CARD_SETTINGS.fields })}
          >
            Select all
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={disabled}
            onClick={() => applyPreset(presetFields(ESSENTIAL_FIELDS))}
          >
            Essential
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={disabled}
            onClick={() => applyPreset(presetFields(MINIMAL_FIELDS))}
          >
            Minimal
          </button>
        </div>
      </div>

      <div className={`hhc-settings-groups${current.visible ? "" : " is-dimmed"}`}>
        {HOME_HERO_CARD_GROUPS.map((group) => {
          const items = HOME_HERO_CARD_FIELD_META.filter((m) => m.group === group.id);
          return (
            <div key={group.id} className="hhc-settings-group">
              <div className="hhc-settings-group-title">{group.label}</div>
              <div className="hhc-field-grid">
                {items.map((item) => {
                  const checked = current.fields[item.id];
                  return (
                    <label
                      key={item.id}
                      className={`hhc-field-opt${checked ? " is-on" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabled || !current.visible}
                        onChange={() => toggleField(item.id)}
                      />
                      <span className="hhc-field-copy">
                        <strong>{item.label}</strong>
                        <span>{item.hint}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="hhc-preview-wrap">
        <div className="hhc-preview-label">Live preview</div>
        {current.visible ? (
          <HomeHeroUserCard
            settings={current}
            user={previewUser}
            businessName={businessName || previewUser.organizationName}
            gstin={gstin}
            planLabel="Active plan"
            isAdmin={isAdmin}
            preview
          />
        ) : (
          <div className="hhc-preview-hidden">
            Operator card is hidden — the Home hero will use a single-column layout.
          </div>
        )}
      </div>

      <p className="section-note" style={{ marginTop: 10 }}>
        Applies to everyone on this Business Profile. Save the Business Profile to apply.
      </p>
    </div>
  );
}
