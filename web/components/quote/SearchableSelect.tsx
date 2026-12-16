"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import "./searchable-select.css";

export type SearchableSelectOption = {
  value: string;
  label: string;
  searchText?: string;
};

type Props = {
  value: string;
  options: ReadonlyArray<SearchableSelectOption>;
  onChange: (value: string) => void;
  id?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  inputClassName?: string;
  "aria-label"?: string;
  emptyLabel?: string;
};

function matches(opt: SearchableSelectOption, q: string): boolean {
  if (!q) return true;
  const hay = `${opt.label} ${opt.searchText ?? ""} ${opt.value}`.toLowerCase();
  return hay.includes(q);
}

/**
 * Searchable single-select for Quotation Category / For.
 * Standalone (no BosRoot) so Quotation V1 and IMS both work.
 */
export function SearchableSelect({
  value,
  options,
  onChange,
  id,
  placeholder = "Search…",
  disabled,
  required,
  className,
  inputClassName,
  emptyLabel = "No matches",
  ...aria
}: Props) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const selected = options.find((o) => o.value === value);
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxH: number } | null>(null);

  const display = query !== null ? query : (selected?.label ?? "");

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    setQuery(null);
  }, [value]);

  const filtered = useMemo(() => {
    const q = (query ?? "").trim().toLowerCase();
    return options.filter((o) => matches(o, q)).slice(0, 40);
  }, [options, query]);

  const syncPos = useCallback(() => {
    const el = inputRef.current;
    if (!el) {
      setPos(null);
      return;
    }
    const r = el.getBoundingClientRect();
    const gap = 4;
    const spaceBelow = window.innerHeight - r.bottom - gap - 8;
    const spaceAbove = r.top - gap - 8;
    const placeAbove = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxH = Math.max(120, Math.min(280, placeAbove ? spaceAbove : spaceBelow));
    const width = Math.max(r.width, Math.min(420, window.innerWidth - 16));
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    const top = placeAbove ? Math.max(8, r.top - gap - maxH) : r.bottom + gap;
    setPos({ left, top, width, maxH });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    syncPos();
    const onScroll = () => syncPos();
    window.addEventListener("resize", syncPos);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", syncPos);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, syncPos, filtered.length, display]);

  useEffect(() => {
    setActive(0);
  }, [query, open, filtered.length]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (rootRef.current?.contains(t)) return;
      if (panelRef.current?.contains(t)) return;
      setOpen(false);
      setQuery(null);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const pick = (opt: SearchableSelectOption) => {
    onChange(opt.value);
    setQuery(null);
    setOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      else if (filtered.length) setActive((i) => Math.min(filtered.length - 1, i + 1));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filtered.length) setActive((i) => Math.max(0, i - 1));
      return;
    }
    if (e.key === "Enter" && open && filtered[active]) {
      e.preventDefault();
      pick(filtered[active]);
      return;
    }
    if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
        setQuery(null);
      }
    }
  };

  const panelStyle: CSSProperties | undefined = pos
    ? {
        position: "fixed",
        left: pos.left,
        top: pos.top,
        width: pos.width,
        maxHeight: pos.maxH,
        zIndex: 1200,
      }
    : undefined;

  const panel =
    open && mounted
      ? createPortal(
          <div
            ref={panelRef}
            id={listId}
            className="qss-panel"
            role="listbox"
            style={panelStyle}
          >
            {!filtered.length ? <div className="qss-empty">{emptyLabel}</div> : null}
            {filtered.map((opt, i) => (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={opt.value === value || i === active}
                className={`qss-option${i === active ? " is-active" : ""}${opt.value === value ? " is-selected" : ""}`}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(opt)}
              >
                {opt.label}
              </button>
            ))}
          </div>,
          document.body,
        )
      : null;

  return (
    <div
      ref={rootRef}
      className={`qss${className ? ` ${className}` : ""}`}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null) && !panelRef.current?.contains(e.relatedTarget as Node | null)) {
          setOpen(false);
          setQuery(null);
        }
      }}
    >
      <input
        ref={inputRef}
        id={id}
        className={inputClassName || "qss-input"}
        value={display}
        disabled={disabled}
        required={required}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label={aria["aria-label"]}
        onChange={(e) => {
          setQuery(e.target.value);
          if (!open) setOpen(true);
          const exact = options.find((o) => o.label.toLowerCase() === e.target.value.trim().toLowerCase());
          if (exact) {
            onChange(exact.value);
            setQuery(null);
          }
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {panel}
    </div>
  );
}
