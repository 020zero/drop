import type { Codec, Entry, JobOptions, Media } from "../../types";
import { choose } from "./choose";
import { convert, frameAt, peek, readMedia, videoCodecs } from "./codecs";
import { audioArgs, bridgeArgs, gifArgs, missing, videoArgs, withFfmpeg } from "./ffmpeg";
import { find, SHORT, type Found, type Item } from "./links";
import { download, Failed, get, headOf, sniff, whole } from "./net";
import { gifTiming, jpegSize, openPicture, pictureType, thumbnail, writePicture } from "./pictures";
import { belowTarget, factsFromLog, Refused, safeName, shortSide, targetRates, lengthOf, planVideo, type Answer, type Ask, type Facts, type Got, type Made, type Progress, type Read } from "./plan";
import { zip } from "./zip";

/*
 * Runs beside the page, so the page stays responsive. One worker handles one conversion and is then thrown away, which also
 * frees its memory. It is also the only part that talks to other sites, and only about a link that somebody pasted.
 */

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
  // Mediabunny does not know Theora and would call such a video a recording.
  const theora = sniff(await headOf(file))?.ext === "ogv";
  const found = theora ? null : await readMedia(file).catch(() => null);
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

// -- links ----------------------------------------------------------------------------

const PREVIEW_WITHIN = 3000;
const limited = async <T,>(count: number, tasks: (() => Promise<T>)[]): Promise<T[]> => {
  const results: T[] = [];
  let at = 0;
  await Promise.all(Array.from({ length: Math.min(count, tasks.length) }, async () => { while (at < tasks.length) { const mine = at++; results[mine] = await tasks[mine](); } }));
  return results;
};

/** A picture from another site, or null. Only real pictures come through, and none of them is worth waiting long for. */
async function still(url: string | null, within: number, most = 12 * 1024 * 1024): Promise<Blob | null> {
  if (!url) return null;
  try {
    const signal = AbortSignal.timeout(within);
    const response = await get(url, signal);
    if (!response.ok || Number(response.headers.get("content-length")) > most) { void response.body?.cancel(); return null; }
    const blob = await whole(response, most);
    if (!blob) return null;
    const type = pictureType(await headOf(blob));
    return type && type !== "heic" ? new Blob([blob], { type: type === "jpg" ? "image/jpeg" : `image/${type}` }) : null;
  } catch {
    return null;
  }
}

/** Its preview, or the picture itself when that is small and the preview is kept from web pages. */
const small = async (item: Item, within: number) => (await still(item.thumb, within)) ?? (item.kind === "image" && item.variants[0].url !== item.thumb && (item.variants[0].size ?? Infinity) < 2e6 ? still(item.variants[0].url, within) : null);

/** What the form needs to know, in the words it already understands from the server. */
async function look(found: Found): Promise<{ media: Media; thumbs: (Blob | null)[] }> {
  const one = found.items.length === 1 ? found.items[0] : null;
  const thumbs = one ? [null as Blob | null] : await limited(12, found.items.map((item) => () => small(item, PREVIEW_WITHIN)));
  const base: Media = { probe_id: "", url: found.url, kind: "post", title: found.title, uploader: found.uploader, site: found.site, duration: null, thumbnail: false, qualities: [], audio: null, image: null, subtitles: [], note: found.note };
  const sounds = (item: Item) => item.variants.some((variant) => variant.sound);
  if (!one) return {
    thumbs, media: { ...base, total: found.total, audio: found.items.some(sounds) ? { bitrate: null, codec: null, size: null } : null, entries: found.items.map((item, i): Entry => ({ title: item.title, duration: item.duration, url: null, item: null, pick: i + 1, kind: item.kind, width: item.width, height: item.height, thumbnail: Boolean(thumbs[i]) })) },
  };

  const moving = one.kind === "video" || (one.kind === "gif" && one.variants[0].video);
  // Some sites do not say how long or large a file is. Its first part usually does.
  // Theora is left out, because the reader does not know it and would report a video without a picture.
  const sample = one.variants.find((variant) => variant.ext !== "ogv");
  const [seen, preview] = await Promise.all([
    sample && (moving || one.kind === "audio") && (!one.duration || (moving && !one.height)) ? peek(sample.url, 5000) : null,
    small(one, one.kind === "image" ? 8000 : PREVIEW_WITHIN),
  ]);
  if (seen) {
    const { facts, tags } = seen;
    Object.assign(one, { duration: facts.duration, width: facts.width || one.width, height: facts.height || one.height });
    sample!.height ??= facts.vcodec ? shortSide(facts) : null; sample!.fps ??= facts.fps; sample!.codec ??= facts.vcodec;
    if (!facts.acodec) sample!.sound = false;
    if (!facts.vcodec) sample!.video = false;
    if (!one.variants.some((variant) => variant.video)) one.kind = "audio";
    if (one.kind === "gif" && (facts.duration ?? 0) > SHORT) one.kind = "video";
    if (found.site === new URL(found.url).hostname.replace(/^www\./, "") && tags.title) { base.title = one.title = tags.title; base.uploader ??= tags.artist ?? null; }
  }
  let thumb = preview;
  if (preview && one.kind === "image") {
    const bitmap = await createImageBitmap(preview).catch(() => null);
    if (bitmap) { if (!one.width) Object.assign(one, { width: bitmap.width, height: bitmap.height }); thumb = await thumbnail(bitmap).catch(() => preview); }
  }
  thumb ??= seen?.frame ? await thumbnail(seen.frame).catch(() => null) : null;

  const videos = one.variants.filter((variant) => variant.video);
  const heights = new Map<number, { height: number; fps: number | null; codecs: string[]; size: number | null }>();
  for (const { height, fps, codec, size } of [...videos].sort((a, b) => Number(b.ext === "mp4") - Number(a.ext === "mp4") || Number(b.original) - Number(a.original)))
    if (height && !heights.has(height)) heights.set(height, { height, fps: fps && Math.round(fps), codecs: codec ? [codec] : [], size });
  const offered = [...heights.values()].sort((a, b) => b.height - a.height);
  // A single size can still be made smaller here, as with a file from the disk.
  if (offered.length === 1) offered.push(...SIZES.filter((size) => size < offered[0].height).map((height) => ({ height, fps: offered[0].fps, codecs: [], size: null })));
  const sound = one.variants.find((variant) => variant.sound && !variant.video) ?? one.variants.find((variant) => variant.sound);
  const { size } = one.variants[0];
  return {
    thumbs: [thumb], media: {
      ...base, kind: one.kind, duration: one.duration, thumbnail: Boolean(thumb) && (one.kind === "image" || Boolean(one.picture)), qualities: offered,
      audio: sound ? { bitrate: seen?.facts.audioRate ? Math.round(seen.facts.audioRate / 1000) : one.kind === "audio" && size && one.duration ? Math.round(size / 125 / one.duration) : null, codec: seen?.facts.acodec ?? (one.kind === "audio" ? sound.ext : null), size: sound.size } : null,
      image: one.kind === "image" ? { width: one.width, height: one.height, format: one.variants[0].ext, size } : null,
    },
  };
}

/** Which names a kind of file goes by. The name a site gives is only kept when the content agrees. */
const FAMILY: Record<string, string[]> = { mp4: ["mp4", "m4v", "m4a", "mov"], mov: ["mov", "mp4"], mkv: ["mkv", "webm"], ogg: ["ogg", "oga", "opus"], opus: ["opus", "ogg"], ogv: ["ogv"], mpg: ["mpg", "mpeg"] };

async function fetchItem({ item, options, name, scratch }: Extract<Ask, { type: "get" }>): Promise<Got> {
  const { variant, asIs } = choose(item, options);
  const withCover = options.thumbnail || (options.mode === "audio" && options.embed_cover !== false && !asIs);
  const [{ file, what }, cover] = await Promise.all([download(variant.url, scratch, report, variant.size), withCover ? still(item.picture, 10_000) : null]);
  const ext = what.ext === variant.ext || FAMILY[what.ext]?.includes(variant.ext) ? variant.ext : what.ext;
  if (options.mode === "video" && what.kind === "audio") throw new Refused("There is no video in this.");
  return { file, ext, cover, name: asIs ? `${safeName(name)}.${ext}` : null };
}

// -- files ----------------------------------------------------------------------------

async function picture(ask: Making): Promise<Made> {
  const { file, facts, options } = ask;
  let source: ImageBitmap | OffscreenCanvas;
  let name = safeName(ask.name);
  let real: [number, number] | null = null;
  if (facts.reader === "picture") {
    source = await openPicture(file, facts.vcodec);
    if (facts.vcodec === "jpg") real = jpegSize(new Uint8Array(await file.slice(0, 1024 * 1024).arrayBuffer()));
  } else if (!facts.vcodec) { // the cover art of a recording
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
  const opened = { width: source.width, height: source.height };
  const { blob, written, width: saved, ext } = await writePicture(source, options);
  const lossless = (options.image_quality ?? 90) >= 100;
  const done = written ? blob : await withFfmpeg(blob, report, (run) => run(["-i", "/in/source", "-c:v", "libwebp", ...(lossless ? ["-lossless", "1"] : ["-quality", String(options.image_quality ?? 90)]), "-f", "webp"], "/out.webp")!);
  const warnings: string[] = [];
  if (real && saved === opened.width && real[0] * real[1] > opened.width * opened.height * 1.01) {
    const [width, height] = real[0] > real[1] === opened.width > opened.height ? real : [real[1], real[0]]; // a photo can be stored turned
    warnings.push(`To save memory, this browser opened the photo smaller: ${opened.width} × ${opened.height} instead of ${width} × ${height}.`);
  }
  return { files: [{ name: `${name}.${ext}`, blob: done, kind: "media" }], warnings };
}

/** What players accept as a cover. */
const COVER = /jpeg|png/;
const asJpeg = async (picture: Blob): Promise<Blob> => {
  try {
    const bitmap = await createImageBitmap(picture);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    return await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
  } catch {
    return picture; // FFmpeg can still convert it
  }
};

type Making = Extract<Ask, { type: "make" }> & { facts: Facts };

async function make(asked: Extract<Ask, { type: "make" }>): Promise<Made> {
  const ask: Making = { ...asked, facts: asked.facts ?? (await read(asked.file)).facts };
  const { file, facts, options, scratch } = ask;
  const about = options.mode === "audio" && ask.about?.cover && !COVER.test(ask.about.cover.type) ? { ...ask.about, cover: await asJpeg(ask.about.cover) } : ask.about;
  if (options.mode === "image") return picture(ask);
  if (options.mode === "video" && !facts.vcodec) throw new Refused("There is no video in this.");
  const began = performance.now();
  const onProgress = (part: number) => { if (performance.now() - began > 80) report({ phase: "converting", percent: Math.min(99.9, part * 100) }); };
  const base = safeName(ask.name);
  const warnings: string[] = [];
  let native = facts.reader === "codecs"; // until the browser's own codecs fail on this file

  const produce = async (how: JobOptions): Promise<{ blob: Blob; ext: string }> => {
    if (native) {
      try {
        return await convert(file, facts, how, scratch, onProgress, about);
      } catch (error) {
        if (error instanceof Refused) throw error;
        if (NO_SPACE.test(String(error))) throw new Refused("There is not enough free space in this browser for the result. Remove finished files, then try again.");
        native = false; // FFmpeg can still do it
      }
    }
    if (how.mode === "video" && how.container !== "gif") {
      const plan = planVideo(facts, how);
      if (!plan.copyVideo && plan.codec !== "h264") {
        const bridge = await withFfmpeg(file, report, (run) => run(bridgeArgs(facts, how), "/bridge.mkv", (part) => onProgress(part / 2))!);
        const copy = new File([bridge], file.name);
        const seen = await readMedia(copy);
        if (seen) return convert(copy, { ...seen.facts, videoRate: facts.videoRate }, { ...how, trim_start: null, trim_end: null }, scratch, (part) => onProgress(0.5 + part / 2), about);
      }
    }
    return withFfmpeg(file, report, async (run, log, core) => {
      if (how.container === "gif") {
        const { palette, paint } = gifArgs(facts, how);
        if (palette) core.FS.writeFile("/palette.png", new Uint8Array(await run(palette, "/colours.png")!.arrayBuffer()));
        return { blob: run(paint, "/out.gif", onProgress)!, ext: "gif" };
      }
      if (about) run(["-i", "/in/source"]);
      const known = missing(about, about ? log() : "");
      const cover = how.mode === "audio" && how.embed_cover !== false && ["mp3", "m4a", "flac"].includes(how.container) && !facts.cover ? about?.cover : null;
      if (cover) core.FS.writeFile("/cover.jpg", new Uint8Array(await cover.arrayBuffer()));
      const { args, ext } = how.mode === "audio" ? audioArgs(facts, how, known, cover ? (COVER.test(cover.type) ? "copy" : "encode") : null) : { args: videoArgs(facts, how, known), ext: how.container };
      return { blob: run(args, `/out.${ext}`, onProgress)!, ext };
    });
  };

  const goal = options.mode === "video" && options.container !== "gif" && options.compression === "target" ? options.target_mb! * 1024 * 1024 : null;
  let used = options;
  let result = await produce(used);
  // Encoders only aim for a bitrate. When a target was missed, aim lower.
  for (let share = 1, again = 0; goal && result.blob.size > goal && again < 2; again++) {
    share *= (goal / result.blob.size) * 0.95;
    used = { ...options, target_mb: options.target_mb! * share };
    targetRates(used.target_mb!, lengthOf(options, facts.duration), Boolean(facts.acodec)); // refuses what cannot work
    result = await produce(used);
  }
  if (goal && result.blob.size > goal) warnings.push("The encoder of this browser could not get below the target size.");

  report({ phase: "finishing", percent: null });
  if (options.mode === "video" && options.compression && options.compression !== "off" && options.compression !== "target" && result.blob.size >= file.size)
    warnings.push("This file was already small, so compressing did not make it smaller. Keep the original.");
  if (options.mode === "video" && belowTarget(facts, used)) warnings.push(`This file was already below ${options.target_mb} MB, so it was not compressed.`);
  const name = `${base}.${result.ext}`;
  const files: Made["files"] = [{ name: name.toLowerCase() === file.name.toLowerCase() ? `${base} - converted.${result.ext}` : name, blob: result.blob, kind: "media" }];
  if (options.thumbnail) {
    const cover = (await readMedia(file).catch(() => null))?.tags.images?.[0];
    const linked = ask.about?.cover;
    if (!cover && linked) files.push({ name: `${base}.${linked.type.split("/")[1].replace("jpeg", "jpg")}`, blob: linked, kind: "thumbnail" });
    if (cover) files.push({ name: `${base}.${cover.mimeType.split("/")[1].replace("jpeg", "jpg")}`, blob: new Blob([cover.data as Uint8Array<ArrayBuffer>], { type: cover.mimeType }), kind: "thumbnail" });
  }
  return { files, warnings };
}

let codecs: Promise<Codec[]> | null = null;

onmessage = async ({ data }: MessageEvent<Ask>) => {
  try {
    if ("codecs" in data && data.codecs) codecs ??= Promise.resolve(data.codecs);
    if (data.type === "codecs") tell({ type: "codecs", codecs: await (codecs ??= videoCodecs()) });
    else if (data.type === "find") {
      const found = await find(data.link, AbortSignal.timeout(45_000));
      const [seen, able] = await Promise.all([data.preview ? look(found) : { media: null as unknown as Media, thumbs: [] }, codecs ??= videoCodecs()]);
      tell({ type: "found", found, ...seen, codecs: able });
    } else if (data.type === "get") tell({ type: "got", got: await fetchItem(data) });
    else if (data.type === "zip") tell({ type: "zipped", blob: await zip(data.files) });
    else if (data.type === "read") {
      codecs ??= videoCodecs();
      tell({ type: "read", read: await read(data.file), codecs: await codecs });
    } else tell({ type: "made", made: await make(data) });
  } catch (error) {
    if (!(error instanceof Refused)) console.error(error);
    tell({ type: "error", code: error instanceof Failed ? error.code : null, message: error instanceof Refused ? error.message : typeof OffscreenCanvas === "undefined" ? "This browser is too old for this file. Update it, or use DROP on your computer." : data.type === "find" || data.type === "get" ? "Something went wrong while reading this link. Try again." : "This file could not be converted in the browser. DROP on your computer may be able to." });
  }
};
