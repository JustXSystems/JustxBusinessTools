"use client";

import Link from "next/link";
import type { ButtonHTMLAttributes, MouseEventHandler, ReactNode } from "react";
import { BosIcon, type BosIconName } from "@/components/bos/icons";
import { cx } from "@/components/bos/cx";
import { fitIconForLabel } from "@/lib/fit-icon";

type FitShared = {
  /** Accessible name; also the default visible label. */
  label: string;
  icon?: BosIconName;
  className?: string;
  children?: ReactNode;
  title?: string;
};

function FitMark({ icon, label, children }: { icon?: BosIconName; label: string; children?: ReactNode }) {
  return (
    <>
      <BosIcon name={icon ?? fitIconForLabel(label)} className="fit-ico" width={16} height={16} />
      <span className="fit-txt">{children ?? label}</span>
    </>
  );
}

/** Text button that collapses to a labeled icon when its container is tight. */
export function FitButton({
  label,
  icon,
  className,
  children,
  title,
  type = "button",
  ...rest
}: FitShared & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      className={cx("fit-btn", className)}
      {...rest}
      aria-label={label}
      title={title ?? label}
    >
      <FitMark icon={icon} label={label}>
        {children}
      </FitMark>
    </button>
  );
}

/** Same compacting behavior for navigation actions. */
export function FitLink({
  href,
  label,
  icon,
  className,
  children,
  title,
  onClick,
}: FitShared & { href: string; onClick?: MouseEventHandler<HTMLAnchorElement> }) {
  return (
    <Link href={href} className={cx("fit-btn", className)} aria-label={label} title={title ?? label} onClick={onClick}>
      <FitMark icon={icon} label={label}>
        {children}
      </FitMark>
    </Link>
  );
}

/** Compact-aware helper text such as Owner/Admin only. */
export function FitNote({ label, className }: { label: string; className?: string }) {
  return (
    <span className={cx("fit-btn", "fit-note", className)} title={label} aria-label={label}>
      <FitMark label={label} />
    </span>
  );
}
