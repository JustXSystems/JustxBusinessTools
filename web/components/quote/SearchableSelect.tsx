"use client";

import { useEffect, useMemo, useState } from "react";
import { SuggestInput, type SuggestOption } from "@/components/ims/shared/SuggestInput";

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

/**
 * Searchable single-select for Quotation Category / For.
 * Typing filters the list; picking commits a catalog value (no free text).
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
  const selected = options.find((o) => o.value === value);
  const [query, setQuery] = useState<string | null>(null);
  const display = query !== null ? query : (selected?.label ?? "");

  useEffect(() => {
    setQuery(null);
  }, [value]);

  const suggestOptions = useMemo<SuggestOption[]>(
    () =>
      options.map((o) => ({
        id: o.value,
        value: o.label,
        label: o.label,
        searchText: `${o.label} ${o.searchText ?? ""} ${o.value}`,
        data: o.value,
      })),
    [options],
  );

  return (
    <div
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setQuery(null);
        }
      }}
    >
      <SuggestInput
        id={id}
        value={display}
        options={suggestOptions}
        disabled={disabled}
        required={required}
        allowFreeText={false}
        openOnFocus
        maxVisible={40}
        emptyLabel={emptyLabel}
        placeholder={placeholder}
        className={className}
        inputClassName={inputClassName}
        aria-label={aria["aria-label"]}
        onChange={(next) => {
          setQuery(next);
          const exact = options.find((o) => o.label.toLowerCase() === next.trim().toLowerCase());
          if (exact) {
            onChange(exact.value);
            setQuery(null);
          }
        }}
        onPick={(opt) => {
          const key = String(opt.data ?? "");
          if (key) onChange(key);
          setQuery(null);
        }}
      />
    </div>
  );
}
