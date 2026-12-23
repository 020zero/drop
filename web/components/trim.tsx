"use client";

import { useEffect, useRef } from "react";
import { clock, parseTime } from "@/lib/format";
import { Checkbox } from "./fields";

const usable = (value: number | null, fallback: number) => (value === null || Number.isNaN(value) ? fallback : value);

export function TimeField({ label, value, placeholder, onChange }: { label: string; value: string; placeholder: string; onChange: (value: string) => void }) {
  const invalid = Number.isNaN(parseTime(value));
  return (
    <input aria-label={label} aria-invalid={invalid} value={value} placeholder={placeholder} autoComplete="off" spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
      className={`control w-24 px-3 tabular-nums placeholder:text-muted ${invalid ? "border-error" : ""}`} />
  );
}

export function Trim({ duration, start, end, precise, showPrecise, onChange, watch, sound }: {
  /** The file itself, when it is on this device, to see or hear where a cut lands. */
  watch?: string | null; sound?: boolean;
  duration: number | null; start: string; end: string; precise: boolean; showPrecise: boolean;
  onChange: (change: { trimStart?: string; trimEnd?: string; preciseTrim?: boolean }) => void;
}) {
  const from = duration ? Math.min(usable(parseTime(start), 0), duration) : 0;
  const to = duration ? Math.min(usable(parseTime(end), duration), duration) : 0;
  const step = duration && duration < 60 ? 0.1 : 1;
  const text = (seconds: number) => (step < 1 ? `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}` : clock(seconds));
  const percent = (seconds: number) => (duration ? (seconds / duration) * 100 : 0);
  const trimmed = Boolean(start || end);

  const player = useRef<HTMLMediaElement>(null);
  const show = (seconds: number) => { if (player.current) player.current.currentTime = seconds; };
  useEffect(() => show(from), [from]);
  useEffect(() => show(Math.max(0, to - 0.05)), [to]);
  useEffect(() => show(from), [watch]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      {watch && (sound
        ? <audio ref={player as React.Ref<HTMLAudioElement>} src={watch} controls preload="metadata" aria-label="Listen before trimming" className="mb-3 h-10 w-full" />
        : <video ref={player as React.Ref<HTMLVideoElement>} src={watch} controls playsInline preload="metadata" aria-label="Watch before trimming" onError={(e) => { e.currentTarget.hidden = true; }}
            className="mb-3 max-h-64 w-full rounded-lg bg-night" />)}
      {duration ? (
        <div className="range-pair relative mb-3 h-6">
          <div className="absolute inset-x-0 top-[11px] h-0.5 rounded bg-line" />
          <div className={`absolute top-[11px] h-0.5 rounded ${trimmed ? "bg-accent" : "bg-muted"}`} style={{ left: `${percent(from)}%`, right: `${100 - percent(to)}%` }} />
          <input type="range" aria-label="Trim start" aria-valuetext={text(from)} min={0} max={duration} step={step} value={from}
            onChange={(e) => { const v = Math.min(Number(e.target.value), to - step); onChange({ trimStart: v > 0 ? text(v) : "" }); }} />
          <input type="range" aria-label="Trim end" aria-valuetext={text(to)} min={0} max={duration} step={step} value={to}
            onChange={(e) => { const v = Math.max(Number(e.target.value), from + step); onChange({ trimEnd: v < duration - step / 2 ? text(v) : "" }); }} />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <TimeField label="Start time" value={start} placeholder="0:00" onChange={(v) => onChange({ trimStart: v })} />
        <span className="text-sm text-muted">to</span>
        <TimeField label="End time" value={end} placeholder={duration ? clock(duration) : "end"} onChange={(v) => onChange({ trimEnd: v })} />
        {duration && trimmed ? <span className="meta">{clock(Math.max(0, to - from))} kept</span> : null}
        {showPrecise && trimmed && (
          <span className="sm:ml-2"><Checkbox checked={precise} onChange={(v) => onChange({ preciseTrim: v })}>Cut at the exact frame (slower)</Checkbox></span>
        )}
      </div>
    </div>
  );
}

/** Pick a frame by looking at it. Only for files on this device, which the page can play. */
export function FramePicker({ src, onChange }: { src: string; onChange: (time: string) => void }) {
  return (
    <video src={src} controls muted playsInline preload="metadata" aria-label="Pause at the frame to save" onError={(e) => { e.currentTarget.hidden = true; }}
      onSeeked={(e) => onChange(text(e.currentTarget.currentTime))} onPause={(e) => onChange(text(e.currentTarget.currentTime))}
      className="max-h-64 w-full rounded-lg bg-night" />
  );
}
const text = (seconds: number) => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, "0")}`;
