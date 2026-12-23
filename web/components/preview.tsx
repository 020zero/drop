"use client";

import { Check, ImagePlay, Music, Play, RotateCw, X } from "lucide-react";
import { engine } from "@/lib/engine";
import { bytes, clock, prettyUrl } from "@/lib/format";
import { RELEASE } from "@/lib/hosted";
import type { Entry, Media } from "@/lib/types";
import { Checkbox } from "./fields";
import { Thumb } from "./thumb";

export function PreviewSkeleton({ label, percent }: { label: string; percent?: number }) {
  return (
    <div role="status" className="flex animate-enter items-center gap-4">
      <div className="relative h-[72px] w-32 shrink-0 overflow-hidden rounded-lg bg-field">
        <div className="absolute inset-y-0 w-1/4 animate-seek bg-line" />
      </div>
      <p className="text-sm text-muted">{label}{percent !== undefined && <span className="ml-2 font-mono text-xs">{Math.round(percent)}%</span>}</p>
    </div>
  );
}

export function PreviewError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex animate-enter items-start gap-3 rounded-[10px] border border-line bg-field py-2 pr-2 pl-4">
      <p className="flex-1 py-2 text-sm text-error">{message}</p>
      {onRetry && <button type="button" onClick={onRetry} className="icon-button" aria-label="Try again"><RotateCw size={16} strokeWidth={1.75} /></button>}
    </div>
  );
}

export function MediaPreview({ media, onClear }: { media: Media; onClear: () => void }) {
  const facts = [
    media.site, clock(media.duration),
    (media.kind === "video" || media.kind === "gif") && media.qualities[0] && `${media.qualities[0].height}p${media.qualities[0].fps && media.qualities[0].fps > 30 ? media.qualities[0].fps : ""}`,
    media.kind === "audio" && media.audio?.codec?.toUpperCase(), media.kind === "audio" && media.audio?.bitrate && `${media.audio.bitrate} kbps`,
    media.kind === "image" && media.image?.width && `${media.image.width} × ${media.image.height}`, media.kind === "image" && bytes(media.image?.size),
  ].filter(Boolean);
  return (
    <div className="flex animate-enter items-center gap-4">
      <Thumb src={media.thumbnail ? engine.probeThumb(media.probe_id) : null} kind={media.kind} className="h-[72px] w-24 sm:w-32" />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 leading-snug font-medium break-words">{media.title}</p>
        {media.uploader && <p className="truncate text-[13px] text-muted">{media.uploader}</p>}
        <p className="meta">{media.kind === "gif" && "GIF\u2003"}{facts.join("\u2003")}</p>
        {media.note && <p className="pt-1 text-[13px] text-muted">{media.note}</p>}
      </div>
      <button type="button" onClick={onClear} className="icon-button self-start" aria-label="Clear"><X size={16} strokeWidth={1.75} /></button>
    </div>
  );
}

const BADGE = { size: 12, strokeWidth: 2, "aria-hidden": true } as const;
const NOUNS = { image: "photo", gif: "GIF", video: "video", audio: "track" };

function Tile({ entry, src, selected, onToggle }: { entry: Entry; src: string | null; selected: boolean; onToggle: () => void }) {
  const kind = entry.kind ?? "image";
  const length = clock(entry.duration);
  return (
    <li>
      <label title={entry.title}
        className={`relative block cursor-pointer overflow-hidden rounded-[10px] border transition-colors duration-100 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent ${selected ? "border-accent" : "border-line hover:border-line-strong"}`}>
        <input type="checkbox" className="sr-only" checked={selected} onChange={onToggle}
          aria-label={[NOUNS[kind], entry.title, length].filter(Boolean).join(", ")} />
        <Thumb src={src} kind={kind} className={`aspect-square w-full rounded-none transition-opacity duration-100 ${selected ? "" : "opacity-40"}`} />
        <span aria-hidden className={`absolute top-1.5 right-1.5 flex size-[18px] items-center justify-center rounded-[5px] border ${selected ? "border-accent bg-accent text-night" : "border-line-strong bg-night"}`}>
          {selected && <Check size={12} strokeWidth={3} />}
        </span>
        {kind !== "image" && (
          <span aria-hidden className="absolute bottom-1.5 left-1.5 flex h-5 items-center gap-1 rounded-[5px] bg-night px-1.5 font-mono text-[11px] text-ink">
            {kind === "gif" ? <ImagePlay {...BADGE} /> : kind === "audio" ? <Music {...BADGE} /> : <Play {...BADGE} />}{length || (kind === "gif" ? "GIF" : "")}
          </span>
        )}
      </label>
    </li>
  );
}

/** One link or drop that holds several files. Everything starts selected. */
export function PostPreview({ media, selected, onSelect, onClear }: {
  media: Media; selected: Set<number>; onSelect: (selected: Set<number>) => void; onClear: () => void;
}) {
  const entries = media.entries ?? [];
  const all = selected.size === entries.length;
  const toggle = (i: number) => { const next = new Set(selected); if (!next.delete(i)) next.add(i); onSelect(next); };
  return (
    <div className="animate-enter">
      <div className="flex items-start gap-2 pb-3">
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 leading-snug font-medium break-words">{media.title}</p>
          <p className="meta">{[media.site, media.uploader, `${selected.size} of ${entries.length} selected`].filter(Boolean).join("\u2003")}</p>
        </div>
        <button type="button" className="control shrink-0 px-3" onClick={() => onSelect(all ? new Set() : new Set(entries.keys()))}>{all ? "Select none" : "Select all"}</button>
        <button type="button" onClick={onClear} className="icon-button" aria-label="Clear"><X size={16} strokeWidth={1.75} /></button>
      </div>
      <ul className="-m-1 grid max-h-80 grid-cols-3 gap-2 overflow-y-auto p-1 sm:grid-cols-5">
        {entries.map((entry, i) => (
          <Tile key={i} entry={entry} selected={selected.has(i)} onToggle={() => toggle(i)}
            src={entry.thumbnail ? engine.probeThumb(entry.probe_id ?? media.probe_id, entry.pick) : null} />
        ))}
      </ul>
      {media.note && <p className="pt-3 text-[13px] text-muted">{media.note}</p>}
    </div>
  );
}

export function PlaylistPreview({ media, selected, onSelect }: { media: Media; selected: Set<number>; onSelect: (selected: Set<number>) => void }) {
  const entries = media.entries ?? [];
  const all = selected.size === entries.length;
  const more = (media.total ?? 0) - entries.length;
  return (
    <div className="animate-enter">
      <div className="flex items-center justify-between gap-4 pb-2">
        <div className="min-w-0">
          <p className="truncate font-medium">{media.title}</p>
          <p className="meta">{selected.size} of {entries.length} selected{more > 0 && `\u2003${more} more not shown`}</p>
        </div>
        <button type="button" className="control shrink-0 px-3" onClick={() => onSelect(all ? new Set() : new Set(entries.keys()))}>{all ? "Select none" : "Select all"}</button>
      </div>
      <ul className="max-h-72 overflow-y-auto rounded-[10px] border border-line bg-field px-3 py-1">
        {entries.map((entry, i) => (
          <li key={i}>
            <Checkbox checked={selected.has(i)} onChange={(on) => { const next = new Set(selected); if (on) next.add(i); else next.delete(i); onSelect(next); }}>
              <span className="flex items-baseline gap-3"><span className="line-clamp-1 flex-1 break-all">{entry.title}</span><span className="meta">{clock(entry.duration)}</span></span>
            </Checkbox>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BatchPreview({ links, closed, onRemove }: { links: string[]; /** The site's name when this page cannot read a link. */ closed: (link: string) => string | null; onRemove: (link: string) => void }) {
  const left = links.filter(closed).length;
  return (
    <div className="animate-enter">
      <p className="meta pb-2">{links.length - left} {links.length - left === 1 ? "link" : "links, one set of options for all"}</p>
      <ul className="max-h-60 overflow-y-auto rounded-[10px] border border-line bg-field pl-4">
        {links.map((link) => {
          const { host, path } = prettyUrl(link);
          return (
            <li key={link} className="flex items-center gap-2 border-line not-first:border-t">
              <span className="min-w-0 flex-1 truncate text-sm">{host}<span className="text-muted">{path}</span></span>
              {closed(link) && <a href={RELEASE} className="shrink-0 rounded text-[13px] text-muted underline decoration-line-strong underline-offset-4 hover:text-ink">Needs the app</a>}
              <button type="button" onClick={() => onRemove(link)} className="icon-button" aria-label={`Remove ${host}${path}`}><X size={16} strokeWidth={1.75} /></button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
