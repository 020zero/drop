import type { JobOptions, Mode } from "../../types";
import { AWKWARD, type Item, type Variant } from "./links";
import { ORIGINAL_AUDIO, Refused } from "./plan";

/* Which of the files behind a link serves a request best, and whether it can be saved exactly as it is. No network in here. */

export interface Choice { variant: Variant; asIs: boolean }

const LOSSLESS = new Set(["flac", "wav", "aiff"]);
/** A ready MP3 below this is not worth taking when there is a better original. */
const GOOD_KBPS = 160;

const picture = (item: Item): Variant => {
  if (!item.picture) throw new Refused("The site offers no thumbnail for this.");
  return { url: item.picture, ext: "jpg", video: false, sound: false, height: null, fps: null, size: null, codec: null, original: true };
};
/** Nothing is asked for that would need the file to be written anew. */
const untouched = (options: JobOptions) => !options.trim_start && !options.trim_end && !options.audio_bitrate && !options.normalize && !options.sample_rate && !options.channels && !options.bit_depth && options.embed_metadata !== false;

function videoFor(item: Item, height: number | null | undefined, container: string | null): Variant {
  const all = item.variants.filter((variant) => variant.video);
  if (!all.length) throw new Refused("There is no video in this.");
  const tall = (variant: Variant) => variant.height ?? Infinity; // unknown, so nothing better can be expected from the others
  const enough = height ? all.filter((variant) => tall(variant) >= height) : [];
  const goal = enough.length ? Math.min(...enough.map(tall)) : Math.max(...all.map(tall));
  const score = (variant: Variant) => (container && variant.ext === container ? 4 : 0) + (AWKWARD.has(variant.ext) ? 0 : 2) + (variant.original ? 1 : 0);
  return all.filter((variant) => tall(variant) === goal).sort((a, b) => score(b) - score(a) || (b.size ?? 0) - (a.size ?? 0))[0];
}

function audioFor(item: Item, options: JobOptions): Variant {
  const sounds = item.variants.filter((variant) => !variant.video && variant.sound);
  if (sounds.length) {
    const wanted = options.container;
    const kbps = (variant: Variant) => (variant.size && item.duration ? variant.size / 125 / item.duration : null);
    const same = sounds.filter((variant) => variant.ext === wanted).sort((a, b) => (b.size ?? 0) - (a.size ?? 0))[0];
    if (same && untouched(options) && (same.original || LOSSLESS.has(wanted) || (kbps(same) ?? 0) >= GOOD_KBPS)) return same;
    return sounds.find((variant) => variant.original) ?? sounds.sort((a, b) => (b.size ?? 0) - (a.size ?? 0))[0];
  }
  // Only the sound is kept, so a smaller picture saves data. Very small copies often have poorer sound too.
  const videos = item.variants.filter((variant) => variant.video && variant.sound);
  if (!videos.length) throw new Refused("This has no sound.");
  return lightest(videos);
}
const lightest = (videos: Variant[]) => [...videos].sort((a, b) => {
  const cost = (variant: Variant) => (AWKWARD.has(variant.ext) ? 1e5 : 0) + (variant.height === null ? 5000 : variant.height >= 480 ? variant.height : 10_000 - variant.height);
  return cost(a) - cost(b) || (b.size ?? 0) - (a.size ?? 0);
})[0];

export function choose(item: Item, options: JobOptions): Choice {
  if (options.mode === "auto") return { variant: item.kind === "audio" ? item.variants.find((variant) => variant.original) ?? item.variants[0] : item.kind === "image" || !item.variants[0].video ? item.variants[0] : videoFor(item, null, "mp4"), asIs: true };
  if (options.mode === "image") {
    if (options.frame_at != null && item.kind !== "image") return { variant: videoFor(item, options.height, null), asIs: false };
    const variant = item.kind === "image" ? item.variants[0] : picture(item);
    return { variant, asIs: options.container === "original" && !options.image_width && !options.image_height };
  }
  if (options.mode === "audio") {
    const variant = audioFor(item, options);
    const original = options.container === "original" && Object.values(ORIGINAL_AUDIO).includes(variant.ext);
    return { variant, asIs: !variant.video && untouched(options) && options.embed_cover !== false && (original || variant.ext === options.container) };
  }
  if (item.kind === "gif" && options.container === "gif" && item.variants[0].ext === "gif") return { variant: item.variants[0], asIs: untouched(options) && (!options.height || (item.height ?? Infinity) <= options.height) };
  const variant = videoFor(item, options.height, options.container);
  const kept = !options.height || (variant.height !== null && variant.height <= options.height);
  return { variant, asIs: variant.ext === options.container && kept && untouched(options) && (options.compression ?? "off") === "off" && (!options.video_codec || options.video_codec === variant.codec) };
}

/** Items that a category can use. Links read in a batch have not been looked at by anyone, so this decides for them. */
export function suited(items: Item[], mode: Mode | "auto" | "subtitles", frame: boolean): number[] {
  const all = items.map((_, i) => i + 1);
  if (mode === "auto") return all;
  const kinds = mode === "video" ? ["video", "gif"] : mode === "audio" ? ["video", "audio"] : ["image"];
  const fitting = all.filter((i) => kinds.includes(items[i - 1].kind));
  if (fitting.length || mode !== "image") return fitting;
  return all.filter((i) => (frame ? items[i - 1].kind !== "audio" : items[i - 1].picture));
}
