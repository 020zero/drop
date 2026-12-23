import {
  AdtsOutputFormat, ALL_FORMATS, BlobSource, BufferTarget, canEncodeAudio, canEncodeVideo, CanvasSink, Conversion, FlacOutputFormat, Input, MkvOutputFormat, MovOutputFormat, Mp3OutputFormat,
  Mp4OutputFormat, OggOutputFormat, Output, Quality, StreamTarget, WavOutputFormat, WebMOutputFormat,
  type AudioCodec, type ConversionAudioOptions, type ConversionVideoOptions, type MetadataTags, type OutputFormat, type StreamTargetChunk, type VideoCodec,
} from "mediabunny";
import type { Codec, JobOptions } from "../../types";
import { ORIGINAL_AUDIO, planAudio, planVideo, windowOf, type Facts } from "./plan";

/*
 * Conversion with the browser's own encoders (WebCodecs), which often run on the graphics chip. Mediabunny reads and
 * writes the containers. Where something is missing, Unable is thrown and FFmpeg takes over.
 */

export class Unable extends Error {}

const OURS: Record<string, string> = { avc: "h264", hevc: "h265" };
const THEIRS: Record<string, VideoCodec> = { h264: "avc", h265: "hevc", vp9: "vp9", av1: "av1" };
const nameOf = (codec: string | null) => (codec?.startsWith("pcm") || codec === "ulaw" || codec === "alaw" ? "pcm" : codec && (OURS[codec] ?? codec));

export const open = (file: Blob) => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

/** H.264 always works, with FFmpeg if need be. The others are only offered where the browser has an encoder for them. */
export async function videoCodecs(): Promise<Codec[]> {
  const others: Codec[] = ["h265", "av1", "vp9"];
  const native = await Promise.all(others.map((codec) => typeof VideoEncoder !== "undefined" && canEncodeVideo(THEIRS[codec], { width: 1280, height: 720 }).catch(() => false)));
  return ["h264", ...others.filter((_, i) => native[i])];
}

export async function readMedia(file: File): Promise<{ facts: Facts; tags: MetadataTags; frame: OffscreenCanvas | null } | null> {
  const input = open(file);
  try {
    if (!(await input.canRead())) return null;
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    if (!video && !audio) return null;
    const vcodec = video && nameOf(await video.getCodec());
    const acodec = audio && nameOf(await audio.getCodec());
    const tracks = [video, audio].filter((track) => track !== null);
    const duration = (await input.getDurationFromMetadata(tracks)) ?? (await input.computeDuration(tracks));
    const pictures = video && (await video.computePacketStats(120));
    const sound = audio && (await audio.computePacketStats(120));
    const tags = await input.getMetadataTags().catch((): MetadataTags => ({}));
    const facts: Facts = {
      reader: "codecs", vcodec, acodec, width: video ? await video.getDisplayWidth() : 0, height: video ? await video.getDisplayHeight() : 0,
      fps: pictures ? Math.round(pictures.averagePacketRate * 100) / 100 : null, duration: duration || null, size: file.size,
      videoRate: pictures ? ((await video.getAverageBitrate()) ?? pictures.averageBitrate) : null, audioRate: sound ? ((await audio!.getAverageBitrate()) ?? sound.averageBitrate) : null,
      sampleRate: audio?.sampleRate ?? null, channels: audio?.numberOfChannels ?? null, bits: null, cover: Boolean(tags.images?.length),
    };
    // Tracks of an unknown kind are left to FFmpeg, which knows many more.
    if ((video && !vcodec) || (audio && !acodec)) return null;
    let frame: OffscreenCanvas | null = null;
    if (video && (await video.canDecode().catch(() => false))) frame = await frameAt(file, Math.min(1, (duration || 0) / 10), 640).catch(() => null);
    return { facts, tags, frame };
  } finally {
    input.dispose();
  }
}

/** The picture shown at this moment. short limits its shorter side. */
export async function frameAt(file: Blob, at: number, short?: number | null): Promise<OffscreenCanvas> {
  const input = open(file);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Unable("frame");
    const [width, height] = [await track.getDisplayWidth(), await track.getDisplayHeight()];
    const size = short && short < Math.min(width, height) ? (width < height ? { width: short } : { height: short }) : {};
    const found = await new CanvasSink(track, size).getCanvas(Math.max(at, await track.getFirstTimestamp()));
    if (!found) throw new Unable("frame");
    return found.canvas as OffscreenCanvas;
  } finally {
    input.dispose();
  }
}

/** Writes to the browser's private disk space, so a long video does not have to fit in memory. */
async function scratchFile(name: string) {
  try {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("drop", { create: true });
    const handle = await folder.getFileHandle(name, { create: true });
    // Workers have this, but TypeScript only knows it from the worker library, which clashes with the page's.
    const access = await (handle as unknown as { createSyncAccessHandle: () => Promise<{ truncate: (size: number) => void; write: (data: Uint8Array, options: { at: number }) => number; flush: () => void; close: () => void }> }).createSyncAccessHandle();
    access.truncate(0);
    const writable = new WritableStream<StreamTargetChunk>({ write: ({ data, position }) => { access.write(data, { at: position }); }, close: () => { access.flush(); access.close(); }, abort: () => access.close() });
    return { target: new StreamTarget(writable, { chunked: true, chunkSize: 4 * 1024 * 1024 }), file: (): Promise<Blob> => handle.getFile() };
  } catch {
    return null; // private windows may refuse
  }
}

const rate = (bitrate: number) => new Quality({ bitrate: Math.round(bitrate), bitrateMode: "variable" });

async function prepareAudio(codec: string, channels: number, sampleRate: number) {
  const native = await canEncodeAudio(codec as AudioCodec, { numberOfChannels: channels, sampleRate }).catch(() => false);
  if (native) return;
  if (codec === "mp3") (await import("@mediabunny/mp3-encoder")).registerMp3Encoder();
  else if (codec === "aac") (await import("@mediabunny/aac-encoder")).registerAacEncoder();
  else if (codec === "flac") (await import("@mediabunny/flac-encoder")).registerFlacEncoder();
  else throw new Unable(codec);
}

function tagsFor(options: JobOptions) {
  // Many files do not say which picture is the cover, and MP4 only takes one that does.
  const front = (images: NonNullable<MetadataTags["images"]>) => images.some((image) => image.kind === "coverFront") ? images : images.map((image, i) => (i ? image : { ...image, kind: "coverFront" as const }));
  return ({ images, raw: _raw, creationTime: _made, ...text }: MetadataTags): MetadataTags => ({
    ...(options.embed_metadata === false ? {} : text), ...(options.mode === "audio" && options.embed_cover !== false && images?.length ? { images: front(images) } : {}),
  });
}

export async function convert(file: File, facts: Facts, options: JobOptions, scratch: string, onProgress: (part: number) => void): Promise<{ blob: Blob; ext: string }> {
  if (typeof VideoEncoder === "undefined" && options.mode === "video" && !planVideo(facts, options).copyVideo) throw new Unable("no encoder");
  if (options.normalize) throw new Unable("volume");
  const cut = windowOf(options, facts.duration);
  const small = file.size < 200 * 1024 * 1024;
  let format: OutputFormat;
  let ext: string;
  let video: ConversionVideoOptions = { discard: true };
  let audio: ConversionAudioOptions = {};

  if (options.mode === "video") {
    const plan = planVideo(facts, options);
    ext = options.container;
    // With the index at the front a video starts playing before it has loaded, but until then all of it is in memory.
    const index = { fastStart: small ? "in-memory" as const : false as const };
    format = ext === "mp4" ? new Mp4OutputFormat(index) : ext === "mov" ? new MovOutputFormat(index) : ext === "webm" ? new WebMOutputFormat() : new MkvOutputFormat();
    video = plan.copyVideo ? {} : { codec: THEIRS[plan.codec], width: plan.width, height: plan.height, fit: "fill", quality: rate(plan.videoRate), forceTranscode: true, keyFrameInterval: 4 };
    if (facts.acodec && !plan.copyAudio) {
      audio = { codec: plan.audioCodec, quality: rate(plan.audioRate), forceTranscode: true, numberOfChannels: Math.min(facts.channels ?? 2, 2), ...((facts.sampleRate ?? 0) > 48_000 ? { sampleRate: 48_000 } : {}) };
      await prepareAudio(plan.audioCodec, audio.numberOfChannels!, audio.sampleRate ?? facts.sampleRate ?? 48_000);
    }
  } else {
    const plan = planAudio(facts, options);
    ext = plan.ext;
    if (!plan.copy && plan.codec !== "pcm") await prepareAudio(plan.codec, plan.channels ?? facts.channels ?? 2, plan.sampleRate ?? facts.sampleRate ?? 48_000);
    if (plan.copy && !Object.values(ORIGINAL_AUDIO).includes(ext)) throw new Unable(ext);
    format = { mp3: () => new Mp3OutputFormat(), m4a: () => new Mp4OutputFormat({ fastStart: "in-memory" }), aac: () => new AdtsOutputFormat(), opus: () => new OggOutputFormat(), ogg: () => new OggOutputFormat(), flac: () => new FlacOutputFormat(), wav: () => new WavOutputFormat() }[ext]!();
    if (!plan.copy) {
      audio = {
        codec: (plan.codec === "pcm" ? (plan.deep ? "pcm-s24" : "pcm-s16") : plan.codec) as AudioCodec, forceTranscode: true,
        ...(plan.codec === "pcm" || plan.codec === "flac" ? {} : { quality: rate(plan.rate) }), ...(plan.codec === "flac" ? { sampleFormat: plan.deep ? "s32" : "s16" } : {}),
        ...(plan.sampleRate ? { sampleRate: plan.sampleRate } : {}), ...(plan.channels ? { numberOfChannels: plan.channels } : {}),
      };
    }
  }

  const input = open(file);
  const disk = await scratchFile(scratch);
  const memory = new BufferTarget();
  try {
    const output = new Output({ format, target: disk?.target ?? memory });
    const conversion = await Conversion.init({
      input, output, video, audio, tracks: "primary", tags: tagsFor(options), showWarnings: false, ...(cut ? { trim: { start: cut.start, ...(cut.end !== null ? { end: cut.end } : {}) } } : {}),
      // Copied video can only start at a key frame. That is what "exact frame" off means.
      copy: { shiftTolerance: Infinity, boundaryPolicy: "expand" },
    });
    const lost = conversion.discardedTracks.find((track) => track.reason !== "discarded_by_user" && !track.reason.startsWith("max_track"));
    if (lost || !conversion.isValid) throw new Unable(lost?.reason ?? "invalid");
    conversion.onProgress = onProgress;
    await conversion.execute();
    return { blob: disk ? await disk.file() : new Blob([memory.buffer!]), ext };
  } finally {
    input.dispose();
  }
}
