import type { Job } from "./types";

export function bytes(value: number | null | undefined): string {
  if (!value) return "";
  const units = ["B", "KB", "MB", "GB"];
  const step = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  const scaled = value / 1024 ** step;
  return `${scaled >= 100 || step === 0 ? Math.round(scaled) : scaled.toFixed(1)} ${units[step]}`;
}

export function clock(seconds: number | null | undefined): string {
  if (seconds == null) return "";
  const s = Math.max(0, Math.round(seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor(s / 60) % 60;
  return hours ? `${hours}:${pad(minutes)}:${pad(s % 60)}` : `${minutes}:${pad(s % 60)}`;
}

/** Reads "90", "1:30" or "1:02:03.5". Empty is null, anything else unreadable is NaN. */
export function parseTime(text: string): number | null {
  const value = text.trim();
  if (!value) return null;
  if (!/^(\d+:){0,2}\d+(\.\d+)?$/.test(value)) return NaN;
  return value.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

/** Every link in a block of pasted text, once each, in order. Other text is returned so it can be reported. */
export function parseLinks(text: string): { links: string[]; rest: string[] } {
  const links = new Set<string>();
  const rest: string[] = [];
  for (const token of text.split(/[\s<>"]+/).filter(Boolean)) {
    const word = token.replace(/[),;]+$/, "");
    if (/^https?:\/\/[^/]+/i.test(word) || /^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]|$)/.test(word)) links.add(word);
    else rest.push(token);
  }
  return { links: [...links], rest };
}

export function prettyUrl(url: string): { host: string; path: string } {
  try {
    const parsed = new URL(url.includes("://") ? url : `https://${url}`);
    return { host: parsed.host.replace(/^www\./, ""), path: decodeURI(parsed.pathname + parsed.search).replace(/^\/$/, "") };
  } catch {
    return { host: url, path: "" };
  }
}

/** Short technical summary, such as "MP4 1080p H.265". */
export function describeOptions({ options }: Pick<Job, "options">): string {
  const parts: string[] = [];
  if (options.mode === "auto") return "";
  if (options.mode === "subtitles") parts.push("Subtitles");
  if (options.container) parts.push(options.container === "original" ? "Original" : options.container.toUpperCase());
  if (options.mode === "video" && options.height) parts.push(`${options.height}p`);
  if (options.mode === "video" && options.video_codec) parts.push(CODEC_NAMES[options.video_codec]);
  if (options.mode === "audio" && options.audio_bitrate) parts.push(`${options.audio_bitrate} kbps`);
  if (options.bit_depth) parts.push(`${options.bit_depth}-bit`);
  if (options.normalize) parts.push("even volume");
  if (options.image_width || options.image_height) parts.push("resized");
  if (options.frame_at != null) parts.push(`frame at ${clock(options.frame_at)}`);
  if (options.compression && options.compression !== "off")
    parts.push(options.compression === "target" ? `${options.target_mb} MB target` : `${options.compression} compression`);
  if (options.trim_start || options.trim_end) parts.push(`${clock(options.trim_start ?? 0)}\u2013${options.trim_end ? clock(options.trim_end) : "end"}`);
  return parts.join("\u2002");
}

const LANGUAGES = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(undefined, { type: "language", fallback: "none" }) : null;

/** "pt-br" becomes "Brazilian Portuguese". Names the site gives are kept when they say more than a code. */
export function languageName(lang: string, name: string): string {
  if (name !== lang && !/^[a-z]{2,3}$/i.test(name)) return name;
  const code = lang.replace(/#\d+$/, "").replace(/-orig$/, "");
  try {
    return LANGUAGES?.of(code) ?? name;
  } catch {
    return name;
  }
}

export const CODEC_NAMES: Record<string, string> = { h264: "H.264", h265: "H.265", vp9: "VP9", av1: "AV1" };
