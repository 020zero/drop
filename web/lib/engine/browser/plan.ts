import { parseTime } from "../../format";
import type { Codec, Compression, JobOptions, Media } from "../../types";
import type { Found, Item } from "./links";

/* Decisions about a conversion, without doing any of it. The rules follow backend/app/media.py, so both engines treat a file alike. */

/** What was read from a file. */
export interface Facts {
  /** Who can read it: the browser's own decoders, or FFmpeg. Pictures are a case of their own. */
  reader: "codecs" | "ffmpeg" | "picture" | "gif";
  vcodec: string | null;
  acodec: string | null;
  width: number;
  height: number;
  fps: number | null;
  duration: number | null;
  size: number;
  /** Bits per second. */
  videoRate: number | null;
  audioRate: number | null;
  sampleRate: number | null;
  channels: number | null;
  bits: number | null;
  cover: boolean;
}

export interface Read { media: Media; facts: Facts; thumb: Blob | null }
/** What a site says about its media, for files that do not carry it themselves. */
export interface About { title: string | null; artist: string | null; cover: Blob | null }
export interface Got { file: Blob; /** Its finished name when it is saved exactly as it came. */ name: string | null; ext: string; cover: Blob | null }
export interface Made { files: { name: string; blob: Blob; kind: "media" | "thumbnail" }[]; warnings: string[] }
export interface Progress { phase: "loading" | "downloading" | "converting" | "finishing"; percent: number | null; received?: number; total?: number; speed?: number | null; eta?: number | null }

export type Ask =
  | { type: "read"; file: File; codecs: Codec[] | null }
  | { type: "make"; file: File; /** null when nobody has read it yet. */ facts: Facts | null; options: JobOptions; name: string; scratch: string; about?: About }
  | { type: "find"; link: string; preview: boolean; codecs: Codec[] | null }
  | { type: "get"; item: Item; options: JobOptions; name: string; scratch: string }
  | { type: "zip"; files: { name: string; blob: Blob }[] }
  | { type: "codecs" };
export type Answer =
  | { type: "read"; read: Read; codecs: Codec[] }
  | { type: "made"; made: Made }
  | { type: "progress"; progress: Progress }
  | { type: "found"; found: Found; media: Media; thumbs: (Blob | null)[]; codecs: Codec[] }
  | { type: "got"; got: Got }
  | { type: "zipped"; blob: Blob }
  | { type: "codecs"; codecs: Codec[] }
  | { type: "error"; message: string; code?: string | null };

export class Refused extends Error {}

const HOLDS_VIDEO: Record<string, string[]> = { mp4: ["h264", "h265", "av1", "vp9"], mov: ["h264", "h265"], webm: ["vp8", "vp9", "av1"], mkv: ["h264", "h265", "av1", "vp9", "vp8"] };
const HOLDS_AUDIO: Record<string, string[]> = { mp4: ["aac", "mp3", "ac3", "eac3"], mov: ["aac", "mp3"], webm: ["opus", "vorbis"], mkv: ["aac", "mp3", "opus", "vorbis", "flac", "ac3", "eac3"] };
const AUDIO_KBPS: Record<Compression, number> = { off: 192, light: 160, balanced: 128, strong: 96, target: 128 };

/** Bits per pixel for H.264, and how much of the source's own bitrate may remain at most. */
const LEVELS = { off: [0.12, 1.1], light: [0.085, 0.7], balanced: [0.055, 0.45], strong: [0.03, 0.25] } as const;
/** The same quality needs less data with a newer codec. */
const THRIFT: Record<Codec, number> = { h264: 1, h265: 0.65, vp9: 0.7, av1: 0.55 };

export interface VideoPlan {
  copyVideo: boolean;
  codec: Codec;
  width: number;
  height: number;
  scaling: boolean;
  videoRate: number;
  copyAudio: boolean;
  audioCodec: "aac" | "opus";
  audioRate: number;
}

export const shortSide = (facts: Facts) => Math.min(facts.width, facts.height);

/** [start, end] in seconds, or null when nothing is cut. */
export function windowOf(options: JobOptions, duration: number | null): { start: number; end: number | null } | null {
  const start = options.trim_start ?? 0;
  const end = options.trim_end && (!duration || options.trim_end < duration) ? options.trim_end : null;
  if (duration && start >= duration) throw new Refused("The trim start is past the end of the media.");
  return start || end ? { start, end } : null;
}

export const lengthOf = (options: JobOptions, duration: number | null) => {
  const cut = windowOf(options, duration);
  return cut ? (cut.end ?? duration ?? 0) - cut.start || null : duration;
};

/** Splits a size budget into bits per second, with 3% left for the container. */
export function targetRates(megabytes: number, length: number | null, sound: boolean): { video: number; audio: number } {
  if (!length) throw new Refused("A target size needs media with a known duration.");
  const total = (megabytes * 8000 / length) * 0.97;
  const audio = !sound ? 0 : total > 900 ? 128 : total > 400 ? 96 : 48;
  if (total - audio < 60) throw new Refused(`That target is too small for this length. Try ${Math.max(1, Math.ceil(((60 + audio) * length) / 8000 / 0.97))} MB or more.`);
  return { video: (total - audio) * 1000, audio: audio * 1000 };
}

/** A target size is a limit. A file that is already below it moves over as it is instead of growing towards it, unless something in it has to be converted. */
export const belowTarget = (facts: Facts, options: JobOptions) =>
  options.compression === "target" && facts.size <= options.target_mb! * 1024 * 1024 && !windowOf(options, facts.duration)
  && Boolean(HOLDS_VIDEO[options.container]?.includes(facts.vcodec ?? "")) && (!options.video_codec || options.video_codec === facts.vcodec) && !(options.height && shortSide(facts) > options.height)
  && (!facts.acodec || (HOLDS_AUDIO[options.container].includes(facts.acodec) && !options.audio_bitrate));

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export function planVideo(facts: Facts, options: JobOptions): VideoPlan {
  const { container } = options;
  const compression = belowTarget(facts, options) ? "off" : options.compression ?? "off";
  const wanted = options.video_codec ?? null;
  const precise = Boolean(windowOf(options, facts.duration)) && options.precise_trim !== false;
  const scaling = Boolean(options.height && shortSide(facts) > options.height);
  const copyVideo = HOLDS_VIDEO[container].includes(facts.vcodec ?? "") && (!wanted || wanted === facts.vcodec) && compression === "off" && !precise && !scaling;
  const codec: Codec = wanted ?? (container === "webm" ? "vp9" : "h264");
  const scale = scaling ? options.height! / shortSide(facts) : 1;
  const width = even(facts.width * scale);
  const height = even(facts.height * scale);

  let audioRate = (options.audio_bitrate ?? AUDIO_KBPS[compression]) * 1000;
  let videoRate: number;
  if (compression === "target") {
    const budget = targetRates(options.target_mb!, lengthOf(options, facts.duration), Boolean(facts.acodec));
    // More than the source has would only add size. An older codec may need up to twice as much for the same picture.
    const older = codec === "h264" && !["h264", "vp8"].includes(facts.vcodec ?? "h264") ? 2 : 1.1;
    videoRate = Math.min(budget.video, facts.videoRate ? Math.max(facts.videoRate * older, 100_000) : Infinity);
    audioRate = Math.min(budget.audio, options.audio_bitrate ? options.audio_bitrate * 1000 : Infinity);
  } else {
    const [bits, share] = LEVELS[compression];
    const roomy = width * height * Math.min(facts.fps ?? 30, 60) * bits;
    // A picture with fewer pixels needs less data, though not in full proportion.
    const source = facts.videoRate ? facts.videoRate * share * scale ** 1.5 : Infinity;
    videoRate = Math.max(Math.min(roomy * THRIFT[codec], source), 100_000);
  }
  return {
    copyVideo, codec, width, height, scaling, videoRate,
    copyAudio: HOLDS_AUDIO[container].includes(facts.acodec ?? "") && !options.audio_bitrate && !precise && (compression === "off" || compression === "light"),
    audioCodec: container === "webm" ? "opus" : "aac", audioRate,
  };
}

export const ORIGINAL_AUDIO: Record<string, string> = { aac: "m4a", mp3: "mp3", opus: "opus", vorbis: "ogg", flac: "flac", pcm: "wav" };
export const AUDIO_CODEC: Record<string, string> = { mp3: "mp3", m4a: "aac", aac: "aac", opus: "opus", flac: "flac", wav: "pcm" };

export interface AudioPlan { copy: boolean; codec: string; ext: string; rate: number; sampleRate: number | null; channels: number | null; deep: boolean }

export function planAudio(facts: Facts, options: JobOptions): AudioPlan {
  if (!facts.acodec) throw new Refused("This media has no audio track.");
  const wanted = options.container;
  if (wanted === "original") return { copy: true, codec: facts.acodec, ext: ORIGINAL_AUDIO[facts.acodec] ?? "mka", rate: 0, sampleRate: null, channels: null, deep: false };
  const codec = AUDIO_CODEC[wanted];
  const changed = options.normalize || options.sample_rate || options.channels || options.bit_depth || options.audio_bitrate;
  const lossless = codec === "pcm" || codec === "flac";
  // Without an explicit choice, stay close to the source instead of inflating the file.
  const source = (facts.audioRate ?? 192_000) / 1000;
  const auto = Math.min([128, 192, 256, 320].find((rate) => rate >= source * 0.98) ?? 320, codec === "opus" ? 256 : 320);
  const most = lossless ? Infinity : 48_000;
  // Copied sound can only be cut between packets, a quarter of a second off in MP3. Encoding again cuts exactly.
  const cut = windowOf(options, facts.duration) !== null;
  return {
    copy: codec === facts.acodec && codec !== "pcm" && !changed && !cut, codec, ext: wanted, rate: (options.audio_bitrate ?? auto) * 1000,
    sampleRate: options.sample_rate ?? ((facts.sampleRate ?? 0) > most ? most : null),
    channels: options.channels ?? (!lossless && (facts.channels ?? 0) > 2 ? 2 : null),
    deep: (options.bit_depth ?? facts.bits ?? 16) > 16,
  };
}

/** The size a picture gets. Keeping proportions fits it inside the box and never enlarges it. */
export function pictureSize(width: number, height: number, options: JobOptions): { width: number; height: number } {
  const { image_width: w, image_height: h } = options;
  if (!w && !h) return { width, height };
  if (options.keep_aspect === false) return { width: w ?? width, height: h ?? height };
  const scale = Math.min((w ?? width) / width, (h ?? height) / height, 1);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** A filename that is valid on Windows, macOS and Linux. */
export function safeName(title: string): string {
  // eslint-disable-next-line no-control-regex
  const text = title.normalize("NFC").replace(/[<>:"/\\|?*\x00-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").replace(/^[ .]+|[ .]+$/g, "").slice(0, 120).replace(/[ .]+$/, "");
  return !text || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(text) ? `drop ${text}`.trim() : text;
}

/** Reads what FFmpeg says about a file, which it only does in words. */
export function factsFromLog(log: string, size: number): Facts {
  const line = (kind: string) => log.split("\n").find((l) => l.includes(`: ${kind}: `) && !l.includes("attached pic")) ?? null;
  const video = line("Video");
  const audio = line("Audio");
  if (!video && !audio) throw new Refused("This file is not a media format DROP can read, or it is damaged.");
  const [, width, height] = video?.match(/, (\d{2,5})x(\d{2,5})/) ?? [];
  const duration = parseTime(log.match(/Duration: (\d+:\d+:\d+\.\d+)/)?.[1] ?? "");
  const rate = (text: string | null) => Number(text?.match(/, (\d+) kb\/s/)?.[1] ?? 0) * 1000 || null;
  const names: Record<string, string> = { hevc: "h265" };
  const codec = (text: string | null, kind: string) => { const name = text?.match(new RegExp(`${kind}: (\\w+)`))?.[1]; return name ? names[name] ?? (name.startsWith("pcm") ? "pcm" : name) : null; };
  const turned = Math.abs(Number(log.match(/rotation of (-?\d+)/)?.[1] ?? 0)) % 180 === 90;
  return {
    reader: "ffmpeg", vcodec: codec(video, "Video"), acodec: codec(audio, "Audio"), width: Number((turned ? height : width) ?? 0), height: Number((turned ? width : height) ?? 0),
    fps: Number(video?.match(/, ([\d.]+) fps/)?.[1] ?? 0) || null, duration: duration || null, size, videoRate: rate(video), audioRate: rate(audio),
    sampleRate: Number(audio?.match(/, (\d+) Hz/)?.[1] ?? 0) || null, channels: audio ? (/ mono/.test(audio) ? 1 : / stereo/.test(audio) ? 2 : 6) : null, bits: null, cover: false,
  };
}
