"use client";

import { Check } from "lucide-react";
import { useId } from "react";

/** Native radios styled as joined segments, so arrow keys and screen readers work without extra code. */
export function Segmented<T extends string>({ label, value, onChange, options, disabled = [] }: {
  label: string; value: T; onChange: (value: T) => void; options: { value: T; label: string; icon?: React.ReactNode }[]; disabled?: T[];
}) {
  const name = useId();
  return (
    <fieldset className="flex rounded-[10px] border border-line bg-field p-[3px]">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <label key={option.value}
          className="flex h-[38px] flex-1 items-center justify-center gap-2 rounded-[7px] px-3 sm:h-8 text-sm whitespace-nowrap text-muted has-checked:bg-line has-checked:text-ink has-disabled:cursor-not-allowed has-disabled:opacity-40 has-focus-visible:outline-2 has-focus-visible:outline-accent [&:not(:has(:disabled))]:hover:text-ink">
          <input type="radio" className="sr-only" name={name} checked={value === option.value} disabled={disabled.includes(option.value)}
            onChange={() => onChange(option.value)} />
          {option.icon}{option.label}
        </label>
      ))}
    </fieldset>
  );
}

export function Checkbox({ checked, onChange, children, disabled }: {
  checked: boolean; onChange: (checked: boolean) => void; children: React.ReactNode; disabled?: boolean;
}) {
  return (
    <label className="flex min-h-11 items-center gap-3 text-sm sm:min-h-10 has-disabled:cursor-not-allowed has-disabled:opacity-50">
      <span className="relative flex size-[18px] shrink-0">
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)}
          className="peer size-full appearance-none rounded-[5px] border border-line-strong bg-field checked:border-accent checked:bg-accent" />
        <Check size={12} strokeWidth={3} aria-hidden className="pointer-events-none absolute inset-0 m-auto text-night opacity-0 peer-checked:opacity-100" />
      </span>
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}

/** One line of the options sheet: label on the left, controls on the right. */
export function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="grid gap-x-6 gap-y-2 border-t border-line py-4 sm:grid-cols-[136px_1fr]">
      <div className="text-sm text-muted sm:pt-2.5">{label}</div>
      <div className="min-w-0">
        {children}
        {hint && <p className="mt-2 text-[13px] text-muted">{hint}</p>}
      </div>
    </div>
  );
}
