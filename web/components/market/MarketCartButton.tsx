"use client";

import { BosIcon } from "@/components/bos/icons";

type Props = {
  inCart: boolean;
  label: string;
  disabled?: boolean;
  onClick: () => void;
  /** Secondary when another primary action (trial) sits beside it. */
  tone?: "primary" | "secondary";
};

/**
 * Compact BOS cart control for catalog cards.
 * The full action stays on `aria-label` / `title`; the visible mark is the cart icon.
 */
export function MarketCartButton({ inCart, label, disabled, onClick, tone = "primary" }: Props) {
  return (
    <button
      type="button"
      className={`tm-cart-btn is-${inCart ? "in-cart" : tone}`}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <BosIcon name={inCart ? "check" : "cart"} />
    </button>
  );
}
