import type { JobOptions } from "../../types";
import { planAudio, planVideo, Refused, shortSide, windowOf, type About, type Facts, type Progress } from "./plan";

/*
 * FFmpeg as WebAssembly, for what the browser cannot do itself: old formats, GIFs and even volume.
 * It is 32 MB and runs on one processor core, so nothing loads it until a file needs it. The faster build with
 * several threads needs response headers that GitHub Pages does not send, see docs/WEBSITE.md.
 */

interface Core {
  FS: {
    mkdir: (path: string) => void; mount: (type: unknown, options: object, path: string) => void; unmount: (path: string) => void;
    filesystems: { WORKERFS: unknown }; rmdir: (path: string) => void; readFile: (path: string) => Uint8Array<ArrayBuffer>; writeFile: (path: string, data: Uint8Array) => void; unlink: (path: string) => void;
  };
  exec: (...args: string[]) => number; ret: number; reset: () => void; setTimeout: (ms: number) => void;
  setLogger: (log: (entry: { message: string }) => void) => void; setProgress: (progress: (entry: { progress: number }) => void) => void;
}

const HOME = `${process.env.NEXT_PUBLIC_DROP_BASE ?? ""}/engine`;
const LOST = new Refused("The converter for this kind of file could not be loaded. Check your connection and try again.");
const TOO_MUCH = new Refused("This file needs more memory than the browser allows. DROP on your computer can convert it.");
let ready: Promise<Core> | null = null;
let log: string[] = [];

async function load(report: (progress: Progress) => void): Promise<Core> {
  const response = await fetch(`${HOME}/ffmpeg-core.wasm`).catch(() => { throw LOST; });
  if (!response.ok || !response.body) throw LOST;
  // The transfer is compressed, so the announced length does not match. The real size is known.
  const total = Number(process.env.NEXT_PUBLIC_DROP_CORE_SIZE) || null;
  const parts: BlobPart[] = [];
  let received = 0;
  const reader = response.body.getReader();
  for (let next = await reader.read().catch(() => { throw LOST; }); !next.done; next = await reader.read().catch(() => { throw LOST; })) {
    parts.push(next.value);
    received += next.value.length;
    report({ phase: "loading", percent: total && Math.min(100, (received / total) * 100), received, total: total ?? undefined });
  }
  const whole = new Blob(parts, { type: "application/wasm" });
  // Kept for the next time, also without internet. Failing here changes nothing for the reader.
  if (response.headers.get("x-kept") === null && "caches" in self) void caches.open(process.env.NEXT_PUBLIC_DROP_ENGINE!).then((cache) => Promise.all([
    cache.put(`${HOME}/ffmpeg-core.wasm`, new Response(whole, { headers: { "Content-Type": "application/wasm", "x-kept": "1" } })), cache.add(`${HOME}/ffmpeg-core.js`),
  ])).catch(() => undefined);
  const wasmBinary = await whole.arrayBuffer();
  const { default: create } = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ `${self.location.origin}${HOME}/ffmpeg-core.js`) as { default: (options: object) => Promise<Core> };
  const core = await create({ wasmBinary, mainScriptUrlOrBlob: "" });
  core.setLogger(({ message }) => { log.push(message); if (log.length > 400) log.splice(0, 200); });
  return core;
}

/** Runs FFmpeg on one file, which is read from disk in pieces instead of being copied into memory. */
export async function withFfmpeg<T>(file: Blob, report: (progress: Progress) => void, work: (run: (args: string[], output?: string, onProgress?: (part: number) => void) => Blob | null, log: () => string, core: Core) => T | Promise<T>): Promise<T> {
  ready ??= load(report);
  ready.catch(() => { ready = null; });
  const core = await ready;
  core.FS.mkdir("/in");
  core.FS.mount(core.FS.filesystems.WORKERFS, { files: [new File([file], "source")] }, "/in");
  const run = (args: string[], output?: string, onProgress?: (part: number) => void) => {
    log = [];
    core.setProgress(({ progress }) => onProgress?.(Math.min(1, Math.max(0, progress))));
    core.setTimeout(-1);
    try {
      core.exec("-hide_banner", "-nostdin", "-y", ...args, ...(output ? [output] : []));
    } catch (error) {
      if (/allocat|enlarge|out of memory/i.test(String(error) + log.slice(-5).join())) throw TOO_MUCH;
      throw error;
    }
    const code = core.ret;
    core.reset();
    if (!output) return null;
    if (code !== 0) {
      if (/cannot allocate|out of memory/i.test(log.join())) throw TOO_MUCH;
      throw new Refused("This file could not be converted. It may be damaged, or protected against copying.");
    }
    const data = core.FS.readFile(output);
    core.FS.unlink(output);
    if (!data.length) throw new Refused("Nothing was left to save. Check the trim times.");
    return new Blob([data]);
  };
  try {
    return await work(run, () => log.join("\n"), core);
  } finally {
    core.FS.unmount("/in");
    core.FS.rmdir("/in");
  }
}

const seconds = (n: number) => n.toFixed(3);

function cut(options: JobOptions, facts: Facts): string[] {
  const trim = windowOf(options, facts.duration);
  if (!trim) return [];
  return [...(trim.start ? ["-ss", seconds(trim.start)] : []), ...(trim.end !== null ? ["-t", seconds(trim.end - trim.start)] : [])];
}

/**
 * An almost lossless copy that the browser can read, so its own encoder can do the rest. H.264 is the only video encoder
 * used here: the ones for VP9 and H.265 crash or crawl in this build.
 */
export const bridgeArgs = (facts: Facts, options: JobOptions): string[] => [
  ...cut(options, facts), "-i", "/in/source", "-map", "0:V:0", ...(facts.acodec ? ["-map", "0:a:0", "-c:a", "flac", "-ac", String(Math.min(facts.channels ?? 2, 2))] : []),
  "-c:v", "libx264", "-preset", "ultrafast", "-crf", "14", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-pix_fmt", "yuv420p", "-map_metadata", options.embed_metadata === false ? "-1" : "0", "-f", "matroska",
];

/** Title and name from the site, for what the file does not say itself. */
export function missing(about: About | undefined, log: string): About | undefined {
  const own = log.split(/^\s*(Stream|Chapter)/m)[0];
  const has = (tag: string) => new RegExp(`^\\s+${tag}\\s*:`, "mi").test(own);
  return about && { ...about, title: has("title") ? null : about.title, artist: has("artist") ? null : about.artist };
}
const named = (options: JobOptions, about?: About) => options.embed_metadata === false ? [] : [...(about?.title ? ["-metadata", `title=${about.title}`] : []), ...(about?.artist ? ["-metadata", `artist=${about.artist}`] : [])];

export function videoArgs(facts: Facts, options: JobOptions, about?: About): string[] {
  const plan = planVideo(facts, options);
  const { container } = options;
  const video = plan.copyVideo ? ["-c:v", "copy"]
    : ["-c:v", "libx264", "-preset", "veryfast", "-b:v", String(Math.round(plan.videoRate)), "-vf", `scale=${plan.width}:${plan.height},setsar=1`, "-pix_fmt", "yuv420p"];
  const audio = !facts.acodec ? ["-an"] : plan.copyAudio ? ["-c:a", "copy"] : ["-c:a", plan.audioCodec === "opus" ? "libopus" : "aac", "-b:a", String(plan.audioRate), "-ac", String(Math.min(facts.channels ?? 2, 2))];
  const tag = (plan.copyVideo ? facts.vcodec : plan.codec) === "h265" && container !== "mkv" ? ["-tag:v", "hvc1"] : [];
  return [
    ...cut(options, facts), "-i", "/in/source", "-map", "0:V:0", ...(facts.acodec ? ["-map", "0:a:0"] : []), ...video, ...tag, ...audio,
    "-map_metadata", options.embed_metadata === false ? "-1" : "0", ...named(options, about), ...(container === "mp4" || container === "mov" ? ["-movflags", "+faststart"] : []),
    ...(plan.copyVideo ? ["-avoid_negative_ts", "make_zero"] : []), "-f", container === "mkv" ? "matroska" : container,
  ];
}

/** cover: a picture at /cover.jpg to put into the file. Players expect a JPG or PNG. */
export function audioArgs(facts: Facts, options: JobOptions, about?: About, cover: "copy" | "encode" | null = null): { args: string[]; ext: string } {
  const plan = planAudio(facts, options);
  const encoder: Record<string, string[]> = {
    pcm: ["-c:a", plan.deep ? "pcm_s24le" : "pcm_s16le"], flac: ["-c:a", "flac", "-sample_fmt", plan.deep ? "s32" : "s16"],
    mp3: ["-c:a", "libmp3lame", "-b:a", String(plan.rate)], aac: ["-c:a", "aac", "-b:a", String(plan.rate)], opus: ["-c:a", "libopus", "-b:a", String(plan.rate)],
  };
  // The volume filter works at 192 kHz and would leave the file that way.
  const rate = plan.sampleRate ?? (options.normalize ? (plan.codec === "opus" ? 48_000 : Math.min(facts.sampleRate ?? 48_000, 48_000)) : null);
  const encode = plan.copy ? ["-c:a", "copy"] : [...(options.normalize ? ["-af", "loudnorm=I=-14:TP=-1.5:LRA=11"] : []), ...encoder[plan.codec], ...(rate ? ["-ar", String(rate)] : []), ...(plan.channels ? ["-ac", String(plan.channels)] : [])];
  const muxer: Record<string, string> = { m4a: "ipod", aac: "adts", mka: "matroska" };
  return { ext: plan.ext, args: [...cut(options, facts), "-i", "/in/source", ...(cover ? ["-i", "/cover.jpg"] : []), "-map", "0:a:0", ...(cover ? ["-map", "1:v:0", ...(cover === "copy" ? ["-c:v", "copy"] : ["-c:v", "mjpeg", "-pix_fmt", "yuvj420p"]), "-disposition:v:0", "attached_pic"] : []), ...encode, "-map_metadata", options.embed_metadata === false ? "-1" : "0", ...named(options, about), ...(plan.ext === "mp3" ? ["-id3v2_version", "3"] : []), "-f", muxer[plan.ext] ?? plan.ext] };
}

/** Two passes, because an animation needs its own palette to keep its colours. */
export function gifArgs(facts: Facts, options: JobOptions): { palette: string[] | null; paint: string[] } {
  const trim = cut(options, facts);
  const scaling = Boolean(options.height && shortSide(facts) > options.height);
  if (!trim.length && !scaling) return { palette: null, paint: ["-i", "/in/source", "-map", "0:v:0", "-c:v", "copy", "-f", "gif"] };
  const size = scaling ? `,scale=${facts.width < facts.height ? `${options.height}:-2` : `-2:${options.height}`}:flags=lanczos` : "";
  const shape = `fps=${Math.min(facts.fps ?? 25, 25)}${size}`;
  return {
    palette: [...trim, "-i", "/in/source", "-map", "0:v:0", "-vf", `${shape},palettegen=stats_mode=diff`, "-frames:v", "1"],
    paint: [...trim, "-i", "/in/source", "-i", "/palette.png", "-lavfi", `[0:v:0]${shape}[v];[v][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`, "-loop", "0", "-f", "gif"],
  };
}
