"use client";

import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Choice } from "@/lib/outputs";

type Value = string | number | null;
type Place = { left: number; width: number; maxHeight: number; top?: number; bottom?: number };

const EDGE = 8;

/**
 * A menu button with a list. Focus stays on the button and the highlighted row is announced from there, which is
 * what screen readers expect of a select. On phones the list is a sheet at the bottom, within reach of a thumb.
 */
export function Select<T extends Value>({ label, value, onChange, options, className = "" }: {
  label: string; value: T; onChange: (value: T) => void; options: Choice<T>[]; className?: string;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  const selected = Math.max(0, options.findIndex((o) => o.value === value));
  const fixed = options.length < 2;

  const show = () => {
    setActive(selected);
    setSheet(window.matchMedia("(max-width: 639px)").matches);
    setPlace(null);
    setOpen(true);
    button.current?.focus();
  };
  const choose = (index: number) => {
    setOpen(false);
    if (options[index] && options[index].value !== value) onChange(options[index].value);
  };

  useLayoutEffect(() => {
    if (!open || sheet) return;
    const measure = () => {
      const at = button.current!.getBoundingClientRect();
      const height = list.current!.scrollHeight + 2;
      const below = window.innerHeight - at.bottom - EDGE - 6;
      const above = at.top - EDGE - 6;
      const up = height > below && above > below;
      const width = Math.min(Math.max(at.width, 272), window.innerWidth - 2 * EDGE);
      setPlace({
        width, left: Math.max(EDGE, Math.min(at.left, document.documentElement.clientWidth - width - EDGE)), maxHeight: Math.min(up ? above : below, 340),
        ...(up ? { bottom: window.innerHeight - at.top + 6 } : { top: at.bottom + 6 }),
      });
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => { window.removeEventListener("resize", measure); window.removeEventListener("scroll", measure, true); };
  }, [open, sheet, options.length]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!sheet && !list.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open, sheet]);

  useEffect(() => {
    if (open) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, place]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const { key } = event;
    if (fixed || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(key)) { event.preventDefault(); show(); }
      return;
    }
    if (key === "Tab") return setOpen(false);
    const to = { ArrowDown: Math.min(active + 1, options.length - 1), ArrowUp: Math.max(active - 1, 0), Home: 0, End: options.length - 1, PageDown: options.length - 1, PageUp: 0 }[key];
    if (to !== undefined) setActive(to);
    else if (key === "Enter" || key === " ") choose(active);
    else if (key === "Escape") setOpen(false);
    else if (key.length === 1) {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 600 ? typed.current.text : "") + key.toLowerCase(), at: now };
      const match = options.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.text));
      if (match >= 0) setActive(match);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const rows = (
    <div ref={list} role="listbox" id={`${id}-list`} aria-label={label} style={sheet ? undefined : { ...place, visibility: place ? undefined : "hidden" }}
      onMouseDown={(e) => e.preventDefault() /* keeps focus on the button */}
      className={sheet
        ? "fixed inset-x-0 bottom-0 z-50 max-h-[70dvh] animate-sheet overflow-y-auto overscroll-contain rounded-t-2xl border-t border-line bg-surface p-2 pb-[max(8px,env(safe-area-inset-bottom))]"
        : "fixed z-50 animate-pop overflow-y-auto overscroll-contain rounded-xl border border-line-strong bg-surface p-1 shadow-[0_8px_24px_rgb(0_0_0/0.35)]"}>
      {sheet && <p aria-hidden className="px-3 pt-2 pb-1 text-[13px] text-muted">{label}</p>}
      {options.map((option, i) => {
        const chosen = i === selected;
        return (
          <div key={String(option.value)} id={`${id}-${i}`} role="option" aria-selected={chosen} data-index={i}
            onPointerMove={(e) => e.pointerType === "mouse" && active !== i && setActive(i)} onClick={() => choose(i)}
            className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 active:bg-line-strong ${sheet ? "min-h-12 text-[15px]" : "min-h-9 text-sm"} ${chosen ? "text-accent" : "text-ink"} ${i === active ? "bg-line" : ""}`}>
            <span className="whitespace-nowrap">{option.label}</span>
            {option.detail && <span className="ml-auto truncate text-[13px] text-muted">{option.detail}</span>}
            <Check size={16} strokeWidth={2.25} aria-hidden className={`shrink-0 ${option.detail ? "" : "ml-auto"} ${chosen ? "" : "invisible"}`} />
          </div>
        );
      })}
    </div>
  );

  return (
    <div className={className}>
      <button ref={button} type="button" role="combobox" aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={open ? `${id}-${active}` : undefined} aria-disabled={fixed || undefined}
        onClick={() => !fixed && (open ? setOpen(false) : show())} onKeyDown={onKeyDown} onBlur={() => setOpen(false)}
        className={`control flex w-full items-center gap-2 pr-2.5 pl-3 text-left ${open ? "border-line-strong bg-line!" : ""} ${fixed ? "cursor-default! text-muted! hover:border-line!" : "active:bg-line"}`}>
        <span className="min-w-0 flex-1 truncate">{options[selected]?.label}</span>
        {!fixed && <ChevronDown size={16} strokeWidth={1.75} aria-hidden className={`shrink-0 text-muted transition-transform duration-120 ${open ? "rotate-180" : ""}`} />}
      </button>
      {open && createPortal(sheet
        ? <><div aria-hidden className="fixed inset-0 z-40 animate-pop touch-none bg-night/70" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(false)} />{rows}</>
        : rows, document.body)}
    </div>
  );
}
