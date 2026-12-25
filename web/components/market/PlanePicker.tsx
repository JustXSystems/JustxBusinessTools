"use client";

import { BosIcon } from "@/components/bos/icons";
import { FitButton } from "@/components/common/FitButton";
import { planeIconForOption } from "@/lib/fit-icon";

export type PlanePickerOption = {
  id: string;
  label: string;
  hint?: string;
  advanced?: boolean;
};

type Props = {
  options: ReadonlyArray<PlanePickerOption>;
  value: string;
  onChange: (id: string) => void;
  showHybridAsk?: boolean;
  onAskHybrid?: () => void;
  hybridAskLabel?: string;
};

/** Cloud SaaS / On-Premise / Both radios that keep full labels only when the card has room. */
export function PlanePicker({
  options,
  value,
  onChange,
  showHybridAsk,
  onAskHybrid,
  hybridAskLabel = "Need both?",
}: Props) {
  if (options.length === 0) return null;
  return (
    <div className="tm-card-modebar">
      <div className="tm-modes" role="radiogroup" aria-label="Choose how to run it">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={value === o.id}
            aria-label={o.label}
            className={`fit-seg${value === o.id ? " is-active" : ""}${o.advanced ? " is-advanced" : ""}`}
            title={o.hint ?? o.label}
            onClick={() => onChange(o.id)}
          >
            <BosIcon name={planeIconForOption(o.id, o.label)} className="fit-ico" width={14} height={14} />
            <span className="fit-txt">
              {o.label}
              {o.advanced ? <em> advanced</em> : null}
            </span>
          </button>
        ))}
      </div>
      {showHybridAsk ? (
        <FitButton
          label={hybridAskLabel}
          icon="plus"
          className="btn btn-ghost btn-sm tm-hybrid-disclose"
          onClick={onAskHybrid}
        />
      ) : null}
    </div>
  );
}
