import type { Codec, Media } from "../../types";
import { convert, frameAt, readMedia, videoCodecs } from "./codecs";
import { audioArgs, bridgeArgs, gifArgs, videoArgs, withFfmpeg } from "./ffmpeg";
import { gifTiming, openPicture, pictureType, thumbnail, writePicture } from "./pictures";
import { factsFromLog, Refused, safeName, shortSide, targetRates, lengthOf, planVideo, type Answer, type Ask, type Facts, type Made, type Progress, type Read } from "./plan";

/* Runs beside the page, so the page stays responsive. One worker handles one conversion and is then thrown away, which also frees its memory. */

const tell = (answer: Answer) => postMessage(answer);
const report = (progress: Progress) => tell({ type: "progress", progress });
const SIZES = [2160, 1440, 1080, 720, 480, 360];
const NO_SPACE = /quota|storage|space/i;

function describe(file: File, facts: Facts, kind: Media["kind"], extra: Partial<Media>): Media {
  const height = shortSide(facts);
  return {
    probe_id: "", url: null, kind, title: file.name.replace(/\.[^.]+$/, "") || "File", uploader: null, site: "On this device", duration: facts.duration, thumbnail: false,
    qualities: height && kind !== "image" ? [height, ...SIZES.filter((s) => s < height)].map((h) => ({ height: h, fps: facts.fps && Math.round(facts.fps), codecs: facts.vcodec ? [facts.vcodec] : [], size: null })) : [],
    audio: facts.acodec ? { bitrate: facts.audioRate ? Math.round(facts.audioRate / 1000) : null, codec: facts.acodec, size: null } : null,
    image: kind === "image" ? { width: facts.width, height: facts.height, format: facts.vcodec, size: facts.size } : null, subtitles: [], ...extra,
  };
}

const BLANK: Facts = { reader: "picture", vcodec: null, acodec: null, width: 0, height: 0, fps: null, duration: null, size: 0, videoRate: null, audioRate: null, sampleRate: null, channels: null, bits: null, cover: false };

async function read(file: File): Promise<Read> {
  if (!file.size) throw new Refused("That file is empty.");
  const type = pictureType(new Uint8Array(await file.slice(0, 32).arrayBuffer()));
  if (type) {
    const bitmap = await openPicture(file, type);
    const facts: Facts = { ...BLANK, vcodec: type, width: bitmap.width, height: bitmap.height, size: file.size };
    const thumb = await thumbnail(bitmap);
    if (type === "gif") {
      const { frames, duration } = gifTiming(new Uint8Array(await file.arrayBuffer()));
      if (frames > 1) {
        const moving: Facts = { ...facts, reader: "gif", duration, fps: Math.round((frames / duration) * 100) / 100 };
        return { facts: moving, thumb, media: describe(file, moving, "gif", { thumbnail: true }) };
      }
    }
    return { facts, thumb, media: describe(file, facts, "image", { thumbnail: true }) };
  }
  const found = await readMedia(file).catch(() => null);
  if (found) {
    const { facts, tags, frame } = found;
    const cover = !facts.vcodec && tags.images?.[0];
    const thumb = frame ? await thumbnail(frame) : cover ? await openPicture(new Blob([cover.data as Uint8Array<ArrayBuffer>], { type: cover.mimeType }), null).then(thumbnail).catch(() => null) : null;
    return { facts, thumb, media: describe(file, facts, facts.vcodec ? "video" : "audio", { title: tags.title || describe(file, facts, "audio", {}).title, uploader: tags.artist ?? null, thumbnail: Boolean(thumb) }) };
  }
  return withFfmpeg(file, report, (run, log) => {
    run(["-i", "/in/source"]);
    const facts = factsFromLog(log(), file.size);
    let frame: Blob | null = null;
    if (facts.vcodec) try { frame = run(["-ss", String(Math.min(1, (facts.duration ?? 0) / 10)), "-i", "/in/source", "-map", "0:V:0", "-frames:v", "1", "-vf", "scale=320:-2", "-f", "image2"], "/thumb.png"); } catch { /* a preview is optional */ }
    return { facts, thumb: frame, media: describe(file, facts, facts.vcodec ? "video" : "audio", { thumbnail: Boolean(frame) }) };
  });
}

async function picture(ask: Extract<Ask, { type: "make" }>): Promise<Made> {
  const { file, facts, options } = ask;
  let source: ImageBitmap | OffscreenCanvas;
  let name = safeName(ask.name);
  if (facts.reader === "picture") source = await openPicture(file, facts.vcodec);
  else if (!facts.vcodec) { // the cover art of a recording
    const cover = (await readMedia(file))?.tags.images?.[0];
    if (!cover) throw new Refused("This recording has no cover art.");
    source = await openPicture(new Blob([cover.data as Uint8Array<ArrayBuffer>], { type: cover.mimeType }), null);
    name += " - cover";
  } else {
    const at = options.frame_at ?? 0;
    if (facts.duration && at >= facts.duration) throw new Refused("That frame time is past the end of the video.");
    source = await (facts.reader === "codecs" ? frameAt(file, at, options.height) : Promise.reject(new Error("ffmpeg")))
      .catch(async () => createImageBitmap(await withFfmpeg(file, report, (run) => run(["-ss", at.toFixed(3), "-i", "/in/source", "-map", "0:V:0", "-frames:v", "1", "-f", "image2"], "/frame.png")!)));
    name += ` at ${Number(at.toFixed(1))}s`;
  }
  const { blob, canvas, ext } = await writePicture(source, options);
  const lossless = (options.image_quality ?? 90) >= 100;
  const done = blob ?? await withFfmpeg(await canvas.convertToBlob({ type: "image/png" }), report, (run) => run(["-i", "/in/source", "-c:v", "libwebp", ...(lossless ? ["-lossless", "1"] : ["-quality", String(options.image_quality ?? 90)]), "-f", "webp"], "/out.webp")!);
  return { files: [{ name: `${name}.${ext}`, blob: done, kind: "media" }], warnings: [] };
}

async function make(ask: Extract<Ask, { type: "make" }>): Promise<Made> {
  const { file, facts, options, scratch } = ask;
  if (options.mode === "image") return picture(ask);
  const began = performance.now();
  const onProgress = (part: number) => { if (performance.now() - began > 80) report({ phase: "converting", percent: Math.min(99.9, part * 100) }); };
  const base = safeName(ask.name);
  const warnings: string[] = [];
  let result: { blob: Blob; ext: string } | null = null;

  if (facts.reader === "codecs") {
    const goal = options.compression === "target" ? options.target_mb! * 1024 * 1024 : null;
    let share = 1;
    try {
      result = await convert(file, facts, options, scratch, onProgress);
      // Encoders only aim for a bitrate. When a target was missed, aim lower.
      for (let again = 0; goal && result.blob.size > goal && again < 2; again++) {
        share *= (goal / result.blob.size) * 0.95;
        targetRates(options.target_mb! * share, lengthOf(options, facts.duration), Boolean(facts.acodec)); // refuses what cannot work
        result = await convert(file, facts, { ...options, target_mb: options.target_mb! * share }, scratch, onProgress);
      }
      if (goal && result.blob.size > goal) warnings.push("The encoder of this browser could not get below the target size.");
    } catch (error) {
      if (error instanceof Refused) throw error;
      if (NO_SPACE.test(String(error))) throw new Refused("There is not enough free space in this browser for the result. Remove finished files, then try again.");
      result = null; // FFmpeg can still do it
    }
  }
  if (!result && options.mode === "video" && options.container !== "gif") {
    const plan = planVideo(facts, options);
    if (!plan.copyVideo && plan.codec !== "h264") {
      const bridge = await withFfmpeg(file, report, (run) => run(bridgeArgs(facts, options), "/bridge.mkv", (part) => onProgress(part / 2))!);
      const copy = new File([bridge], file.name);
      const seen = await readMedia(copy);
      if (seen) result = await convert(copy, { ...seen.facts, videoRate: null }, { ...options, trim_start: null, trim_end: null }, scratch, (part) => onProgress(0.5 + part / 2));
    }
  }
  result ??= await withFfmpeg(file, report, async (run, _log, core) => {
    if (options.container === "gif") {
      const { palette, paint } = gifArgs(facts, options);
      if (palette) core.FS.writeFile("/palette.png", new Uint8Array(await run(palette, "/colours.png")!.arrayBuffer()));
      return { blob: run(paint, "/out.gif", onProgress)!, ext: "gif" };
    }
    const { args, ext } = options.mode === "audio" ? audioArgs(facts, options) : { args: videoArgs(facts, options), ext: options.container };
    return { blob: run(args, `/out.${ext}`, onProgress)!, ext };
  });

  report({ phase: "finishing", percent: null });
  if (options.mode === "video" && options.compression && options.compression !== "off" && options.compression !== "target" && result.blob.size >= file.size)
    warnings.push("This file was already small, so compressing did not make it smaller. Keep the original.");
  const name = `${base}.${result.ext}`;
  const files: Made["files"] = [{ name: name.toLowerCase() === file.name.toLowerCase() ? `${base} - converted.${result.ext}` : name, blob: result.blob, kind: "media" }];
  if (options.thumbnail) {
    const cover = (await readMedia(file).catch(() => null))?.tags.images?.[0];
    if (cover) files.push({ name: `${base}.${cover.mimeType.split("/")[1].replace("jpeg", "jpg")}`, blob: new Blob([cover.data as Uint8Array<ArrayBuffer>], { type: cover.mimeType }), kind: "thumbnail" });
  }
  return { files, warnings };
}

let codecs: Promise<Codec[]> | null = null;

onmessage = async ({ data }: MessageEvent<Ask>) => {
  try {
    if (data.type === "read") {
      codecs ??= data.codecs ? Promise.resolve(data.codecs) : videoCodecs();
      tell({ type: "read", read: await read(data.file), codecs: await codecs });
    } else tell({ type: "made", made: await make(data) });
  } catch (error) {
    console.error(error);
    tell({ type: "error", message: error instanceof Refused ? error.message : typeof OffscreenCanvas === "undefined" ? "This browser is too old for this file. Update it, or use DROP on your computer." : "This file could not be converted in the browser. DROP on your computer may be able to." });
  }
};
