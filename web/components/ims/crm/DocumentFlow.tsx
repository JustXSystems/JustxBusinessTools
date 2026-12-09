"use client";

import "./crm.css";
import {
  DOCUMENT_FLOW_MODULE,
  DOCUMENT_FLOW_NODES,
  type DocumentFlowLink,
  type DocumentFlowNodeKey,
} from "@/lib/ims/crm";
import { useIms } from "../core";

type Props = {
  links?: ReadonlyArray<DocumentFlowLink> | null;
  /** Highlight this node as the current context. */
  current?: DocumentFlowNodeKey;
  className?: string;
};

/** Horizontal ERP document chain — Enquiry → … → Payment. Linked nodes navigate. */
export function DocumentFlow({ links, current, className }: Props) {
  const { navigate } = useIms();
  const byNode = new Map((links ?? []).map((l) => [l.node, l]));

  return (
    <div className={`ims-crm-flow${className ? ` ${className}` : ""}`} role="navigation" aria-label="Document flow">
      {DOCUMENT_FLOW_NODES.map((node) => {
        const link = byNode.get(node.key);
        const linked = Boolean(link?.id || link?.active);
        const isCurrent = current === node.key || Boolean(link?.active);
        const mod = link?.module ?? DOCUMENT_FLOW_MODULE[node.key];
        const canOpen = Boolean(link?.id && mod);

        return (
          <button
            key={node.key}
            type="button"
            className={["ims-crm-flow-node", linked ? "is-linked" : "", isCurrent ? "is-current" : ""].filter(Boolean).join(" ")}
            disabled={!canOpen}
            title={link?.label || node.label}
            onClick={() => {
              if (!canOpen || !link?.id || !mod) return;
              const intent = link.open?.startsWith("open:") ? link.open : `open:${link.id}`;
              navigate(mod, intent);
            }}
          >
            <span className="ims-crm-flow-dot" aria-hidden="true" />
            <span className="ims-crm-flow-label">{node.short}</span>
            {link?.label && link.label !== node.label ? <span className="ims-crm-flow-ref">{link.label}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

export default DocumentFlow;
