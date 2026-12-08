"use client";

import { useId, useState, type ReactNode } from "react";

type Props = {
  title: string;
  summary: string;
  /** Open on first paint when the user likely needs this panel. */
  defaultOpen?: boolean;
  children: ReactNode;
};

/** Progressive disclosure shell for expert Billing flows (U2). */
export function BillingDisclose({ title, summary, defaultOpen = false, children }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();

  return (
    <div className={`tm-disclose${open ? " is-open" : ""}`}>
      <button
        type="button"
        className="tm-disclose-toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="tm-disclose-copy">
          <strong>{title}</strong>
          <em>{summary}</em>
        </span>
        <span className="tm-disclose-chevron" aria-hidden>
          {open ? "Hide" : "Show"}
        </span>
      </button>
      {open ? (
        <div id={panelId} className="tm-disclose-body" role="region" aria-label={title}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
