"use client";

import { Button, Dialog, Switch } from "@/components/bos";
import { DEFAULT_QUICK_COUNT, HOME_SECTIONS, type QuickActionDef } from "./home-layout";

/** Show / hide home sections and choose quick actions. Saved per browser. */
export function HomeCustomize({
  open,
  onClose,
  hidden,
  setHidden,
  available,
  chosen,
  setChosen,
}: {
  open: boolean;
  onClose: () => void;
  hidden: ReadonlyArray<string>;
  setHidden: (v: string[]) => void;
  available: ReadonlyArray<QuickActionDef>;
  chosen: ReadonlyArray<string>;
  setChosen: (v: string[]) => void;
}) {
  const effective = chosen.length
    ? chosen.filter((id) => available.some((q) => q.id === id))
    : available.slice(0, DEFAULT_QUICK_COUNT).map((q) => q.id);

  const toggleSection = (id: string, on: boolean) => setHidden(on ? hidden.filter((h) => h !== id) : [...hidden, id]);
  const toggleQuick = (id: string) => setChosen(effective.includes(id) ? effective.filter((q) => q !== id) : [...effective, id]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title="Customize home"
      description="Choose what your IMS home shows. Saved on this device."
      icon={{ tone: "blue", glyph: "⚙" }}
      actionsNote={
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setHidden([]);
            setChosen([]);
          }}
        >
          Reset to default
        </Button>
      }
      actions={
        <Button size="sm" variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="ims-hc">
        <div className="ims-hc-col">
          <div className="ims-lp-group-title">Sections</div>
          <ul className="ims-hc-list">
            {HOME_SECTIONS.map((s) => {
              const on = !hidden.includes(s.id);
              return (
                <li key={s.id} className="ims-hc-row">
                  <span className="ims-cell-stack">
                    <span className="ims-strong">{s.label}</span>
                    <small className="ims-faint">{s.desc}</small>
                  </span>
                  <Switch checked={on} onChange={(v) => toggleSection(s.id, v)} aria-label={`Show ${s.label}`} />
                </li>
              );
            })}
          </ul>
        </div>
        <div className="ims-hc-col">
          <div className="ims-lp-group-title">Quick actions · {effective.length} selected</div>
          <div className="ims-hc-quick" role="group" aria-label="Quick actions">
            {available.map((q) => {
              const on = effective.includes(q.id);
              return (
                <button
                  key={q.id}
                  type="button"
                  className={`ims-hc-qa${on ? " is-on" : ""}`}
                  aria-pressed={on}
                  onClick={() => toggleQuick(q.id)}
                >
                  <span aria-hidden="true">{q.icon}</span>
                  {q.label}
                  <span className="ims-hc-qa-check" aria-hidden="true">
                    {on ? "✓" : "+"}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="ims-faint" style={{ marginTop: 10 }}>
            Only actions your role can use are listed. They appear in the order you pick them.
          </p>
        </div>
      </div>
    </Dialog>
  );
}
