import { APP } from "./app";
import { bytes, CODEC_NAMES, parseTime } from "./format";
import type { Codec, Compression, ItemKind, JobOptions, Media, Mode, Quality } from "./types";

/*
 * Everything DROP can produce, in one place. The buttons, menus, advanced settings and the request sent to
 * the server are all read from here, so none of them can show or send something the others do not know.
 */

export interface Choice<T = string> { value: T; label: string; detail?: string }

export interface Format extends Choice {
  /** What the quality menu offers. */
  quality: "video" | "bitrate" | "lossless" | "original" | "picture" | "exact";
  bitrates?: number[];
  codecs?: Codec[];
  /** Advanced settings that do something for this format. */
  settings: Setting[];
}

export type Setting =
  | "trim" | "codec" | "audioBitrate" | "compression" | "subtitles" | "thumbnail" | "metadata"
  | "artwork" | "normalize" | "sampleRate" | "channels" | "source" | "resize" | "details";

const VIDEO: Setting[] = ["trim", "codec", "audioBitrate", "compression", "subtitles", "metadata", "thumbnail"];
const SOUND: Setting[] = ["trim", "normalize", "sampleRate", "channels", "metadata", "artwork", "thumbnail"];
const PICTURE: Setting[] = ["source", "resize", "details"];
const without = (list: Setting[], ...drop: Setting[]) => list.filter((s) => !drop.includes(s));

export const FORMATS: Record<Mode, Format[]> = {
  video: [
    { value: "mp4", label: "MP4", detail: "Plays everywhere", quality: "video", codecs: ["h264", "h265", "av1", "vp9"], settings: VIDEO },
    { value: "mkv", label: "MKV", detail: "Holds any codec", quality: "video", codecs: ["h264", "h265", "av1", "vp9"], settings: VIDEO },
    { value: "webm", label: "WEBM", detail: "For the web", quality: "video", codecs: ["vp9", "av1"], settings: VIDEO },
    { value: "mov", label: "MOV", detail: "For Apple editors", quality: "video", codecs: ["h264", "h265"], settings: VIDEO },
  ],
  audio: [
    { value: "mp3", label: "MP3", detail: "Plays everywhere", quality: "bitrate", bitrates: [320, 256, 192, 128, 96], settings: SOUND },
    { value: "m4a", label: "M4A", detail: "AAC with tags", quality: "bitrate", bitrates: [320, 256, 192, 128, 96], settings: SOUND },
    { value: "aac", label: "AAC", detail: "Bare stream, no tags", quality: "bitrate", bitrates: [320, 256, 192, 128, 96], settings: without(SOUND, "metadata", "artwork") },
    { value: "opus", label: "OPUS", detail: "Smallest for its quality", quality: "bitrate", bitrates: [256, 192, 128, 96], settings: without(SOUND, "sampleRate", "artwork") },
    { value: "flac", label: "FLAC", detail: "Lossless", quality: "lossless", settings: SOUND },
    { value: "wav", label: "WAV", detail: "Uncompressed", quality: "lossless", settings: without(SOUND, "artwork") },
    { value: "original", label: "Original audio", detail: "Not converted", quality: "original", settings: ["trim", "metadata", "artwork", "thumbnail"] },
  ],
  image: [
    { value: "original", label: "Original", detail: "Not converted", quality: "original", settings: PICTURE },
    { value: "jpg", label: "JPG", detail: "Opens everywhere", quality: "picture", settings: PICTURE },
    { value: "png", label: "PNG", detail: "Lossless", quality: "exact", settings: PICTURE },
    { value: "webp", label: "WEBP", detail: "Smaller files", quality: "picture", settings: PICTURE },
  ],
};

/** Only offered for media that is a GIF to begin with. */
const GIF: Format = { value: "gif", label: "GIF", detail: "Stays an animation", quality: "video", settings: ["trim"] };

export const MODES: { value: Mode; label: string; noun: string }[] = [
  { value: "video", label: "Video", noun: "video" },
  { value: "audio", label: "Audio", noun: "audio" },
  { value: "image", label: "Image", noun: "image" },
];

export const CUSTOM = -1;
const PICTURE_QUALITY = 90;
const HEIGHTS = [2160, 1440, 1080, 720, 480, 360];

/** Everything the composer lets you choose. Typed fields stay text until they are used. */
export interface Draft {
  mode: Mode;
  format: string;
  /** Height, kbps, bits or percent, depending on the format. null is the best there is. */
  quality: number | null;
  customQuality: string;
  codec: Codec | null;
  audioBitrate: number | null;
  compression: Compression;
  targetMb: string;
  metadata: boolean;
  thumbnail: boolean;
  artwork: boolean;
  normalize: boolean;
  sampleRate: number | null;
  channels: number | null;
  subtitleFormat: "srt" | "vtt";
  embedSubtitles: boolean;
  width: string;
  height: string;
  keepAspect: boolean;
  details: boolean;
  // Belongs to one piece of media, so it is never remembered.
  trimStart: string;
  trimEnd: string;
  preciseTrim: boolean;
  subtitles: string[];
  source: "thumbnail" | "frame";
  frameAt: string;
  frameHeight: number | null;
  /** Several items: let DROP pick what suits each one. */
  auto: boolean;
}

const ADVANCED = {
  customQuality: "85", codec: null, audioBitrate: null, compression: "off" as Compression, targetMb: "25", metadata: true, thumbnail: false, artwork: true,
  normalize: false, sampleRate: null, channels: null, subtitleFormat: "srt" as const, embedSubtitles: false, width: "", height: "", keepAspect: true, details: true,
};
const TIMES = { trimStart: "", trimEnd: "", preciseTrim: true };
const PER_MEDIA = { ...TIMES, subtitles: [] as string[], source: "thumbnail" as const, frameAt: "", frameHeight: null, width: "", height: "", auto: true };

export const DEFAULT_DRAFT: Draft = { mode: "video", format: "mp4", quality: null, ...ADVANCED, ...PER_MEDIA };

// -- what the detected media allows -----------------------------------------------

export interface Capabilities {
  /** Why a category cannot be used, or null when it can. */
  blocked: Record<Mode, string | null>;
  /** "unread" is a link nobody has looked at yet, "many" is several links or a playlist. */
  kind: ItemKind | "mixed" | "many" | "unread";
  heights: Quality[];
  imported: boolean;
  /** A video or recording can give its thumbnail, one of its frames, or both. */
  thumbnail: boolean;
  frame: boolean;
  duration: number | null;
  sourceBitrate: number | null;
  silent: boolean;
  /** More than one item, so settings for one place in one recording do not apply. */
  several: boolean;
  /** Converted inside the page: the video codecs this browser can make. null when a server does it. */
  codecs: Codec[] | null;
}

const OPEN = { video: null, audio: null, image: null };

/** able: the video codecs of the page, for links that nobody has read yet. */
export function capabilitiesOf(media: Media | null, picked: Set<number>, batch: boolean, able: Codec[] | null = null): Capabilities {
  const base: Capabilities = { blocked: OPEN, kind: "unread", heights: [], imported: false, thumbnail: true, frame: true, duration: null, sourceBitrate: null, silent: false, several: false, codecs: able };
  if (batch) return { ...base, kind: "many", several: true };
  if (!media) return base;
  const imported = Boolean(media.upload_id || media.entries?.some((entry) => entry.upload_id));
  if (media.kind === "playlist") return { ...base, kind: "many", several: true };

  const chosen = media.kind === "post" ? (media.entries ?? []).filter((_, i) => picked.has(i)) : [];
  const kinds = new Set(media.kind === "post" ? chosen.map((entry) => entry.kind ?? "image") : [media.kind]);
  const kind = kinds.size === 1 ? [...kinds][0] : kinds.size ? "mixed" : "many";
  const moving = kinds.has("video") || kinds.has("gif");
  const silent = !media.audio;
  const single = media.kind !== "post";
  // The preview of an imported clip is one of its own frames, so there is no separate thumbnail to save.
  const thumbnail = kind === "audio" ? media.thumbnail : moving && (single ? media.thumbnail && !imported : !imported);
  const frame = kind === "video" || kind === "gif";
  const recording = kind === "audio";
  return {
    codecs: media.local?.codecs ?? null, kind, imported, silent, several: chosen.length > 1, thumbnail, frame, duration: media.duration, sourceBitrate: media.audio?.bitrate ?? null, heights: media.qualities,
    blocked: {
      video: moving || !kinds.size ? null : recording ? "This is sound only, so there is no video." : "This is a picture, so there is no video.",
      audio: !kinds.size || (!silent && (moving || recording || kinds.has("audio"))) ? null
        : kind === "image" ? "This is a picture, so there is no sound." : "This has no sound.",
      image: kind !== "audio" || thumbnail ? null : "This recording has no cover art.",
    },
  };
}

export function formatsFor(mode: Mode, caps: Capabilities): Format[] {
  if (caps.codecs && caps.imported && mode === "image") return FORMATS.image.filter((f) => f.value !== "original"); // it is on the disk already
  const possible = mode === "video" && caps.codecs ? FORMATS.video.filter((f) => f.codecs!.some((codec) => caps.codecs!.includes(codec))) : FORMATS[mode];
  return mode === "video" && caps.kind === "gif" ? [GIF, ...possible.filter((f) => ["mp4", "webm"].includes(f.value))] : possible;
}

/** The video codecs that can be chosen for a format. */
export const codecsFor = (format: string, caps: Capabilities): Codec[] =>
  (FORMATS.video.find((f) => f.value === format)?.codecs ?? []).filter((codec) => !caps.codecs || caps.codecs.includes(codec));

const formatOf = (draft: Draft): Format => (draft.format === "gif" ? GIF : FORMATS[draft.mode].find((f) => f.value === draft.format)) ?? FORMATS[draft.mode][0];

/**
 * Sites offer more than 1080p only as AV1 or VP9. Android's own decoders for these end well below 4K, so many phones could not play
 * such a file at all. The app starts with the largest size that is there as H.264, and the larger ones stay in the list.
 */
function forPhones(caps: Capabilities): number | null {
  if (!APP) return null;
  if (!caps.heights.length) return caps.kind === "many" || caps.kind === "unread" ? 1080 : null;
  const plays = caps.heights[0].height > 1080 ? caps.heights.find((q) => q.codecs.includes("h264")) : undefined;
  return plays && plays !== caps.heights[0] ? plays.height : null;
}

export function qualitiesFor(mode: Mode, format: string, caps: Capabilities): Choice<number | null>[] {
  const found = [GIF, ...FORMATS[mode]].find((f) => f.value === format)!;
  switch (found.quality) {
    case "video": {
      const phone = forPhones(caps);
      const label = phone ? "Best for phones" : "Best available";
      if (caps.heights.length) return [
        { value: null, label, detail: `${phone ?? caps.heights[0].height}p` },
        ...caps.heights.map((q) => ({ value: q.height, label: `${q.height}p${q.fps && q.fps > 30 ? ` ${q.fps} fps` : ""}`, detail: q.size ? `about ${bytes(q.size)}` : undefined })),
      ];
      return [{ value: null, label, detail: phone ? `up to ${phone}p` : undefined }, ...HEIGHTS.map((h) => ({ value: h, label: `Up to ${h}p`, detail: h === 2160 ? "4K" : undefined }))];
    }
    case "bitrate":
      return [
        { value: null, label: "Best available", detail: caps.sourceBitrate ? `${caps.sourceBitrate} kbps source` : undefined },
        ...found.bitrates!.map((rate) => ({ value: rate, label: `${rate} kbps`, detail: caps.sourceBitrate && rate > caps.sourceBitrate * 1.15 ? "above source" : undefined })),
      ];
    case "lossless":
      return [{ value: null, label: "Same as source" }, { value: 16, label: "16-bit", detail: "CD" }, { value: 24, label: "24-bit", detail: "larger" }];
    case "picture":
      return [
        { value: 100, label: format === "webp" ? "Original quality" : "Highest quality", detail: format === "webp" ? "lossless" : "largest" }, { value: PICTURE_QUALITY, label: "High quality" },
        { value: 75, label: "Balanced" }, { value: 50, label: "Compressed" }, { value: CUSTOM, label: "Custom" },
      ];
    case "exact": return [{ value: null, label: "Lossless" }];
    case "original": return [{ value: null, label: "Original quality" }];
  }
}

export const defaultQuality = (mode: Mode, format: string) => (mode === "image" && ["jpg", "webp"].includes(format) ? PICTURE_QUALITY : null);

/** The advanced settings that apply right now. */
export function settingsFor(draft: Draft, caps: Capabilities): Set<Setting> {
  const list = new Set(formatOf(draft).settings);
  if (caps.several) { list.delete("trim"); list.delete("subtitles"); }
  if (caps.codecs) list.delete("details"); // new pictures never carry them
  if (draft.mode === "image") {
    if (caps.kind === "image" || caps.kind === "mixed" || !caps.frame) list.delete("source");
    else list.delete("details"); // thumbnails and frames carry no camera details
  }
  if (draft.mode === "video" && caps.silent && caps.heights.length) list.delete("audioBitrate");
  if (caps.kind === "audio" && !caps.thumbnail) { list.delete("thumbnail"); list.delete("artwork"); }
  if (draft.mode === "video" && caps.imported) list.delete("thumbnail");
  return list;
}

// -- changing the draft -------------------------------------------------------------

/** A new category starts from its own defaults. Only what means the same in both is kept. */
export function withMode(draft: Draft, mode: Mode, caps: Capabilities): Draft {
  const format = mode === "video" && caps.kind === "gif" ? "gif" : mode === "image" && caps.imported && (caps.codecs || caps.kind === "image") ? "jpg" : FORMATS[mode][0].value;
  const times = mode === "image" ? TIMES : { trimStart: draft.trimStart, trimEnd: draft.trimEnd, preciseTrim: draft.preciseTrim };
  return {
    ...DEFAULT_DRAFT, ...times, mode, format, quality: defaultQuality(mode, format), auto: false,
    metadata: mode === "image" ? true : draft.metadata, source: caps.thumbnail ? "thumbnail" : "frame",
  };
}

export function withFormat(draft: Draft, format: string, caps: Capabilities): Draft {
  return settle({ ...draft, format, auto: false }, caps);
}

/** Drops every value that the current format and media cannot use. */
function settle(draft: Draft, caps: Capabilities): Draft {
  const next = { ...draft };
  const format = formatOf(next);
  const qualities = qualitiesFor(next.mode, next.format, caps);
  if (!qualities.some((q) => q.value === next.quality)) {
    const below = format.quality === "video" && next.quality ? qualities.find((q) => q.value !== null && q.value < next.quality!) : undefined;
    next.quality = below ? below.value : defaultQuality(next.mode, next.format);
  }
  if (next.codec && !codecsFor(next.format, caps).includes(next.codec)) next.codec = null;
  if (next.codec === "av1" && next.compression === "target") next.compression = "off";
  const active = settingsFor(next, caps);
  if (!active.has("trim")) Object.assign(next, TIMES);
  if (!active.has("compression")) next.compression = "off";
  if (!active.has("audioBitrate")) next.audioBitrate = null;
  if (!active.has("subtitles")) next.subtitles = [];
  if (!active.has("normalize")) next.normalize = false;
  if (!active.has("sampleRate")) next.sampleRate = null;
  if (!active.has("channels")) next.channels = null;
  if (!active.has("thumbnail")) next.thumbnail = false;
  if (next.mode === "image") {
    if (next.source === "thumbnail" && !caps.thumbnail && caps.frame) next.source = "frame";
    if (next.source === "frame" && !caps.frame) next.source = "thumbnail";
  }
  return next;
}

/** The draft as it applies to this media. A remembered choice never leaks into media it does not fit. */
export function fit(draft: Draft, caps: Capabilities): Draft {
  let next = draft;
  if (caps.blocked[draft.mode]) next = withMode(draft, MODES.find((m) => !caps.blocked[m.value])?.value ?? draft.mode, caps);
  if (!formatsFor(next.mode, caps).some((f) => f.value === next.format)) next = { ...withMode(next, next.mode, caps) };
  return { ...settle(next, caps), auto: draft.auto };
}

/** Where a new piece of media starts, given what the reader likes to use. */
export function startFor(draft: Draft, caps: Capabilities): Draft {
  const special = caps.kind === "gif" && draft.mode === "video" || caps.kind === "image" && caps.imported && draft.mode === "image" && draft.format === "original";
  return fit(special ? { ...withMode(draft, draft.mode, caps), auto: draft.auto } : draft, caps);
}

export const forgetMedia = (draft: Draft): Draft => ({ ...draft, ...PER_MEDIA });

// -- checking and sending -------------------------------------------------------------

/** The first problem with the current choices, or null. */
export function draftProblem(draft: Draft, caps: Capabilities): string | null {
  const { duration } = caps;
  if (draft.mode !== "image") {
    const start = parseTime(draft.trimStart);
    const end = parseTime(draft.trimEnd);
    if (Number.isNaN(start) || Number.isNaN(end)) return "Write trim times like 1:30 or 90.";
    if (end !== null && end <= (start ?? 0)) return "The trim end must be after the start.";
    if (duration && start !== null && start >= duration) return "The trim start is past the end of the media.";
  } else {
    if (draft.source === "frame" && caps.kind !== "image") {
      const at = parseTime(draft.frameAt || "0");
      if (at === null || Number.isNaN(at)) return "Write the frame time like 1:30 or 90.";
      if (duration && at >= duration) return "That frame time is past the end of the video.";
    }
    for (const side of [draft.width, draft.height]) if (side && !(Number.isInteger(Number(side)) && Number(side) >= 16 && Number(side) <= 8192)) return "Enter a picture size between 16 and 8192 pixels.";
    const percent = Number(draft.customQuality);
    if (draft.quality === CUSTOM && !(Number.isInteger(percent) && percent >= 10 && percent <= 100)) return "Enter a quality between 10 and 100 percent.";
    if (caps.imported && caps.kind === "image" && draft.format === "original" && !draft.width && !draft.height && draft.details)
      return "Nothing would change. Choose another format or size, or remove the camera details.";
  }
  if (draft.mode === "video" && draft.compression === "target" && !(Number(draft.targetMb) >= 1 && Number(draft.targetMb) <= 4096))
    return "Enter a target size between 1 and 4096 MB.";
  return null;
}

/** The request body for these choices. Only settings that apply are sent. */
export function toOptions(draft: Draft, caps: Capabilities): JobOptions {
  const on = settingsFor(draft, caps);
  const options: JobOptions = { mode: draft.mode, container: draft.format };
  if (draft.mode === "image") {
    if (formatOf(draft).quality === "picture") options.image_quality = draft.quality === CUSTOM ? Number(draft.customQuality) : draft.quality ?? PICTURE_QUALITY;
    if (draft.width) options.image_width = Number(draft.width);
    if (draft.height) options.image_height = Number(draft.height);
    if (draft.width || draft.height) options.keep_aspect = draft.keepAspect;
    if (on.has("details")) options.embed_metadata = draft.details;
    if (on.has("source") && draft.source === "frame") Object.assign(options, { frame_at: parseTime(draft.frameAt || "0"), height: draft.frameHeight });
    return options;
  }
  if (on.has("trim") && (draft.trimStart || draft.trimEnd)) Object.assign(options, { trim_start: parseTime(draft.trimStart), trim_end: parseTime(draft.trimEnd), precise_trim: draft.preciseTrim });
  if (on.has("metadata")) options.embed_metadata = draft.metadata;
  if (on.has("thumbnail")) options.thumbnail = draft.thumbnail;
  if (draft.mode === "audio") {
    const kind = formatOf(draft).quality;
    if (kind === "bitrate") options.audio_bitrate = draft.quality;
    if (kind === "lossless") options.bit_depth = draft.quality;
    if (on.has("artwork")) options.embed_cover = draft.artwork;
    if (on.has("normalize")) options.normalize = draft.normalize;
    if (on.has("sampleRate")) options.sample_rate = draft.sampleRate;
    if (on.has("channels")) options.channels = draft.channels;
    return options;
  }
  options.height = draft.quality ?? forPhones(caps);
  if (on.has("codec")) options.video_codec = draft.codec;
  if (on.has("audioBitrate")) options.audio_bitrate = draft.audioBitrate;
  if (on.has("compression")) Object.assign(options, { compression: draft.compression, target_mb: draft.compression === "target" ? Number(draft.targetMb) : null });
  if (on.has("subtitles") && draft.subtitles.length) Object.assign(options, { subtitles: draft.subtitles, subtitle_format: draft.subtitleFormat, embed_subtitles: draft.embedSubtitles });
  return options;
}

/** How many advanced settings differ from their defaults, for the closed panel. */
export function changedSettings(draft: Draft, caps: Capabilities): string[] {
  const on = settingsFor(draft, caps);
  const image = draft.mode === "image";
  return [
    on.has("trim") && (draft.trimStart || draft.trimEnd) && "Trimmed",
    on.has("codec") && draft.codec && CODEC_NAMES[draft.codec],
    on.has("compression") && draft.compression !== "off" && (draft.compression === "target" ? `${draft.targetMb} MB` : "Compressed"),
    draft.subtitles.length > 0 && "Subtitles",
    draft.normalize && "Even volume", draft.sampleRate && `${draft.sampleRate / 1000} kHz`, draft.channels && (draft.channels === 1 ? "Mono" : "Stereo"),
    image && on.has("source") && draft.source === "frame" && `Frame at ${draft.frameAt || "0:00"}`,
    image && (draft.width || draft.height) && "Resized", on.has("details") && !draft.details && "Details removed",
    draft.thumbnail && "Thumbnail",
  ].filter(Boolean) as string[];
}

// -- remembering ----------------------------------------------------------------------

const KEY = "drop.output";

export function loadDraft(): Draft {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Draft> | null;
    if (!saved?.mode || !FORMATS[saved.mode]?.some((f) => f.value === saved.format)) return DEFAULT_DRAFT;
    return fit({ ...DEFAULT_DRAFT, ...saved, ...PER_MEDIA }, capabilitiesOf(null, new Set(), false));
  } catch {
    return DEFAULT_DRAFT;
  }
}

export function saveDraft(draft: Draft) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...draft, ...PER_MEDIA }));
  } catch {
    // Storage can be blocked. Choices then last until the page closes.
  }
}
