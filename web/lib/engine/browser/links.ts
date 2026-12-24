import { keepsOut } from "../../sites";
import type { ItemKind } from "../../types";
import { bytes } from "../../format";
import { Failed, get, keepsPagesOut, MOST, publicUrl, refusal, sniff, whole } from "./net";
import { Refused } from "./plan";

/*
 * Finds the media behind a link, through interfaces that sites publish for programs. Nothing here reads a page that was
 * made for people, signs in, or works around a refusal. A site that offers no such interface is left to DROP on a computer.
 */

/** One file that a site offers. Unknown values are null and get known once the file is here. */
export interface Variant { url: string; ext: string; video: boolean; sound: boolean; height: number | null; fps: number | null; size: number | null; codec: string | null; original: boolean }
export interface Item {
  kind: ItemKind; title: string; duration: number | null; width: number | null; height: number | null;
  /** A small preview, and the picture to save as thumbnail or cover. */
  thumb: string | null; picture: string | null; variants: Variant[];
  /** What it is called on its site, which stays the same when the list around it changes. */
  key?: string;
  /** Its name says more than its place in the list. */
  named?: boolean;
}
export interface Found { site: string; url: string; title: string; uploader: string | null; items: Item[]; total: number; note: string | null; post: boolean }

/** More than this in one go is a mirror, not a download. */
export const MOST_ITEMS = 60;

/* eslint-disable @typescript-eslint/no-explicit-any -- the answers of other sites have no types, so every field is read with care */
type Any = any;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** Sites call silent clips GIFs, however long they are. A real GIF of a long one would be enormous. */
export const SHORT = 12;

export const plain = (html: unknown, most = 140): string | null => {
  const text = String(html ?? "").replace(/<(br|\/p)[^>]*>/gi, " ").replace(/<[^>]*>/g, "").replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name: string) => {
    if (name[0] !== "#") return ENTITIES[name] ?? whole;
    const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 31 && code < 0x110000 ? String.fromCodePoint(code) : "";
  }).replace(/\s+/g, " ").trim();
  return !text ? null : text.length > most ? `${text.slice(0, most).replace(/\s\S*$/, "")}…` : text;
};
const number = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : null; };
/** "95.3", 95.3 or "1:35" */
const seconds = (value: unknown) => (typeof value === "string" && value.includes(":") ? value.split(":").reduce((sum, part) => sum * 60 + Number(part), 0) || null : number(value));
const extension = (path: string) => /\.([a-z\d]{2,5})$/i.exec(path.split(/[?#]/)[0])?.[1].toLowerCase() ?? "";
const decode = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };
/** Addresses in an answer are as untrusted as the answer. */
const safe = (url: unknown): string | null => { try { return publicUrl(String(url)).href; } catch { return null; } };

const VIDEO = new Set(["mp4", "m4v", "mov", "webm", "mkv", "avi", "ogv", "mpg", "mpeg", "ts", "wmv", "flv"]);
const AUDIO = new Set(["mp3", "m4a", "aac", "opus", "ogg", "oga", "flac", "wav", "aiff"]);
const IMAGE = new Set(["jpg", "jpeg", "png", "webp", "gif", "avif", "bmp"]);
const kindOf = (ext: string): "video" | "audio" | "image" | null => (VIDEO.has(ext) ? "video" : AUDIO.has(ext) ? "audio" : IMAGE.has(ext) ? "image" : null);

const file = (url: string, ext: string, rest: Partial<Variant> = {}): Variant => {
  const video = !AUDIO.has(ext) && !IMAGE.has(ext);
  return { url, ext: ext === "jpeg" ? "jpg" : ext, video, sound: !IMAGE.has(ext), height: null, fps: null, size: null, codec: null, original: true, ...rest };
};
const item = (kind: ItemKind, title: string, variants: Variant[], rest: Partial<Item> = {}): Item => ({ kind, title, duration: null, width: null, height: null, thumb: null, picture: null, variants, ...rest });

/** Even the description of an item with thousands of files stays far below this. */
const MOST_JSON = 30 * 1024 ** 2;

async function json(url: string, signal: AbortSignal): Promise<Any> {
  const response = await get(url, signal);
  if (!response.ok) { void response.body?.cancel(); throw refusal(response.status, new URL(url).hostname); }
  try { return JSON.parse(await (await whole(response, MOST_JSON))!.text()); } catch (error) { if (signal.aborted) throw error; throw new Failed(`${new URL(url).hostname} sent an answer that DROP does not understand.`); }
}

type Reader = (url: URL, signal: AbortSignal) => Promise<Omit<Found, "url" | "total"> & { total?: number } | null>;

// -- Wikimedia Commons ----------------------------------------------------------------

function commonsItem(page: Any): Item | null {
  const info = page.videoinfo?.[0];
  if (!info?.url) return null;
  const name = String(page.title).replace(/^File:/, "");
  const title = name.replace(/\.\w+$/, "");
  const bare = (url: string) => { const clean = new URL(url); clean.search = ""; return clean.href; };
  const ext = extension(name);
  const kind = info.mediatype === "VIDEO" ? "video" : info.mediatype === "AUDIO" ? "audio" : info.mime === "image/gif" ? "gif" : IMAGE.has(ext) ? "image" : null;
  if (!kind) return null;
  const size = { duration: number(info.duration), width: number(info.width), height: number(info.height), thumb: safe(info.thumburl) };
  const picture = size.thumb?.replace(/\/\d+px-/, `/${Math.min(1280, Math.max(320, size.width ?? 320))}px-`) ?? null;
  const variants = [file(bare(info.url), ext === "ogg" && kind === "video" ? "ogv" : ext, { size: number(info.size), height: kind === "video" ? Math.min(size.width!, size.height!) : null, video: kind === "video", sound: kind !== "gif" && kind !== "image" })];
  // Smaller copies for players. Lists of segments are not files.
  for (const copy of info.derivatives ?? []) {
    const type = /^(video|audio)\/(webm|mp4|ogg|mpeg|quicktime)/.exec(copy.type ?? "");
    if (!type || !copy.transcodekey || !safe(copy.src)) continue;
    variants.push(file(bare(copy.src), type[2] === "mpeg" ? "mp3" : type[2] === "quicktime" ? "mov" : type[2] === "ogg" && type[1] === "video" ? "ogv" : type[2], {
      video: type[1] === "video", height: type[1] === "video" ? Math.min(number(copy.height) ?? 0, number(copy.width) ?? Infinity) || null : null, original: false, codec: /vp9/.test(copy.type) ? "vp9" : /av01/.test(copy.type) ? "av1" : /vp8/.test(copy.type) ? "vp8" : null,
    }));
  }
  return item(kind, title, variants, { ...size, picture: kind === "audio" ? null : picture, thumb: kind === "audio" ? null : size.thumb, named: true, key: name });
}

const commons: Reader = async (url, signal) => {
  const media = decode(url.hash).match(/^#\/media\/(File:.+)/)?.[1];
  const page = decode(url.searchParams.get("title") ?? url.pathname.replace(/^\/wiki\//, "")).replaceAll("_", " ");
  if (!/(^|\.)wikimedia\.org$/.test(url.hostname) && !(/\.wikipedia\.org$/.test(url.hostname) && (media || /^File:/i.test(page)))) return null;
  if (!/^commons(\.m)?\.wikimedia\.org$/.test(url.hostname) && !/\.wikipedia\.org$/.test(url.hostname)) return null;
  const title = media ?? page;
  const query: Record<string, string> = { action: "query", prop: "videoinfo", viprop: "url|size|mime|mediatype|derivatives|extmetadata", viextmetadatafilter: "Artist", viurlwidth: "320", format: "json", formatversion: "2", origin: "*" };
  const group = /^Category:/i.test(title);
  if (group) Object.assign(query, { generator: "categorymembers", gcmtitle: title, gcmtype: "file", gcmlimit: String(MOST_ITEMS) });
  else if (/^File:/i.test(title)) query.titles = title;
  else throw new Refused("Paste the link of one file or of a category on Wikimedia Commons.");
  const answer = await json(`https://commons.wikimedia.org/w/api.php?${new URLSearchParams(query)}`, signal);
  const pages: Any[] = answer.query?.pages ?? [];
  if (!group && !pages[0]?.videoinfo) throw new Refused("This file is not on Wikimedia Commons.");
  const items = pages.map(commonsItem).filter((found) => found !== null);
  if (!items.length) throw new Refused(group ? "This category has no videos, sounds or pictures of its own." : `DROP cannot open ${extension(title).toUpperCase() || "this kind of"} files.`);
  return {
    site: "Wikimedia Commons", title: group ? title.replace(/^Category:/i, "") : items[0].title, uploader: group ? null : plain(pages[0].videoinfo[0].extmetadata?.Artist?.value, 60), items, post: group,
    note: group && answer.continue?.gcmcontinue ? `Only the first ${pages.length} files of this category are shown.` : null,
  };
};

// -- Internet Archive -----------------------------------------------------------------

const archive: Reader = async (url, signal) => {
  if (!/^(www\.)?archive\.org$/.test(url.hostname)) return null;
  const [, id, inside] = /^\/(?:details|download|embed|cors)\/([\w.-]+)\/?(.*)$/.exec(url.pathname) ?? [];
  if (!id) throw new Refused("Paste the link of one item in the Internet Archive.");
  const answer = await json(`https://archive.org/metadata/${id}`, signal);
  const about = answer.metadata;
  if (!about || !Array.isArray(answer.files)) throw new Refused(answer.is_dark ? "The Internet Archive has taken this item down." : "There is no such item in the Internet Archive.");
  const collections: string[] = [about.collection ?? []].flat();
  if (about.mediatype === "collection") throw new Refused("This is a collection. Paste the link of one item in it.");
  if (String(about["access-restricted-item"]) === "true" || about.nodownload || collections.some((name) => /^(stream_only|inlibrary|printdisabled)$/.test(name))) throw new Refused("The Internet Archive lends or streams this item, but does not offer it for download.");
  const at = (name: string) => `https://archive.org/cors/${id}/${name.split("/").map(encodeURIComponent).join("/")}`; // the address that other websites may read
  const files = new Map<string, Any>(answer.files.map((entry: Any) => [entry.name, entry]));
  const root = (entry: Any): Any => { let now = entry; for (let i = 0; i < 5 && now.source === "derivative" && files.has(now.original); i++) now = files.get(now.original); return now; };
  const usable = [...files.values()].filter((entry) => String(entry.private) !== "true" && !/^(Thumbnail|Item Tile|Spectrogram|Columbia Peaks|JPEG Thumb)$/.test(entry.format) && !/\.thumbs\//.test(entry.name) && kindOf(extension(entry.name)));
  const pictures = usable.filter((entry) => kindOf(extension(entry.name)) === "image" && entry.source === "original");
  const front = pictures.find((entry) => /cover|front|folder/i.test(entry.name)) ?? pictures[0];
  const picture = front ? at(front.name) : files.has("__ia_thumb.jpg") ? at("__ia_thumb.jpg") : null;
  const thumb = files.has("__ia_thumb.jpg") ? at("__ia_thumb.jpg") : picture;

  // The same recording exists in several formats. They belong to the file they were made from.
  const groups = new Map<string, Any[]>();
  for (const entry of usable) {
    if (kindOf(extension(entry.name)) === "image" && entry.source !== "original") continue; // waveforms and previews
    const { name } = root(entry);
    groups.set(name, [...(groups.get(name) ?? []), entry]);
  }
  let items = [...groups].map(([name, entries]): Item => {
    const kinds = entries.map((entry) => kindOf(extension(entry.name))!);
    const kind = kinds.includes("video") ? "video" : kinds.includes("audio") ? "audio" : "image";
    const first = files.get(name) ?? entries[0];
    const best = entries.find((entry) => entry.height > 0) ?? first;
    const variants = entries.filter((entry) => kindOf(extension(entry.name)) !== "image" || kind === "image").map((entry) => file(at(entry.name), extension(entry.name), {
      size: number(entry.size), height: kind === "video" ? Math.min(number(entry.height) ?? 0, number(entry.width) ?? Infinity) || null : null, original: entry.source === "original", codec: /h\.?264/i.test(entry.format) ? "h264" : null,
    }));
    return item(kind === "image" && extension(name) === "gif" ? "gif" : kind, plain(first.title) ?? name.split("/").pop()!.replace(/\.\w+$/, ""), variants, {
      duration: seconds(first.length) ?? seconds(best.length), width: number(best.width), height: number(best.height), named: true, key: name,
      ...(kind === "image" ? { thumb: (number(first.size) ?? 1e9) < 1.5e6 ? at(name) : null } : kind === "video" ? { thumb: entries.length && groups.size > 1 ? null : thumb, picture: groups.size > 1 ? null : thumb } : { thumb, picture }),
    });
  });
  const wanted = inside && items.filter(({ variants }) => variants.some((variant) => decode(new URL(variant.url).pathname) === decode(`/cors/${id}/${inside}`)));
  if (wanted && wanted.length) items = wanted;
  else if (items.some(({ kind }) => kind === "video" || kind === "audio")) items = items.filter(({ kind }) => kind !== "image" && kind !== "gif"); // covers and scans of the box
  if (!items.length) throw new Refused("This item has no video, sound or pictures that DROP can open.");
  const total = items.length;
  const by = plain([about.creator ?? []].flat()[0], 60);
  if (total === 1 && !inside) items[0].title = plain(about.title) ?? items[0].title;
  return { site: "Internet Archive", title: (total === 1 && inside && items[0].title) || plain(about.title) || id, uploader: by, items: items.slice(0, MOST_ITEMS), total, post: total > 1, note: total > MOST_ITEMS ? `Only the first ${MOST_ITEMS} of ${total} files are shown.` : null };
};

// -- Bluesky --------------------------------------------------------------------------

const bluesky: Reader = async (url, signal) => {
  if (url.hostname !== "bsky.app") return null;
  const [, who, key] = /^\/profile\/([^/]+)\/post\/(\w+)/.exec(url.pathname) ?? [];
  if (!who) throw new Refused("Paste the link of one post on Bluesky.");
  const api = "https://public.api.bsky.app/xrpc/";
  const did = who.startsWith("did:") ? who : String((await json(`${api}com.atproto.identity.resolveHandle?handle=${encodeURIComponent(who)}`, signal)).did);
  const uri = `at://${did}/app.bsky.feed.post/${key}`;
  const [answer, account] = await Promise.all([
    json(`${api}app.bsky.feed.getPosts?uris=${encodeURIComponent(uri)}`, signal),
    json(did.startsWith("did:web:") ? `https://${decode(did.slice(8))}/.well-known/did.json` : `https://plc.directory/${encodeURIComponent(did)}`, signal),
  ]);
  const post = answer.posts?.[0];
  if (!post) throw new Refused("This post does not exist any more.");
  // People can ask apps not to show their posts to visitors without an account.
  if (post.author?.labels?.some((label: Any) => label.val === "!no-unauthenticated")) throw new Refused("The author only shows this post to people who are signed in.");
  const home = safe(account.service?.find((service: Any) => String(service.id).endsWith("#atproto_pds"))?.serviceEndpoint);
  const embed = post.record?.embed?.media ?? post.record?.embed;
  const view = post.embed?.media ?? post.embed;
  const title = plain(post.record?.text, 90) ?? "Post";
  const blob = (data: Any) => `${home}xrpc/com.atproto.sync.getBlob?${new URLSearchParams({ did, cid: String(data?.ref?.$link) })}`;
  const items: Item[] = [];
  for (const [i, picture] of (embed?.images ?? embed?.items ?? []).entries()) {
    const ext = String(picture.image?.mimeType).split("/")[1]?.replace("jpeg", "jpg");
    if (picture.image?.ref && IMAGE.has(ext)) items.push(item("image", plain(picture.alt) ?? title, [file(blob(picture.image), ext, { size: number(picture.image.size) })], { width: number(picture.aspectRatio?.width), height: number(picture.aspectRatio?.height), thumb: null, key: String(picture.image.ref.$link) })); // its preview server does not let web pages in
  }
  if (embed?.video?.ref) {
    const { width, height } = embed.aspectRatio ?? {};
    const still = safe(view?.thumbnail);
    items.push(item(embed.presentation === "gif" ? "gif" : "video", title, [file(blob(embed.video), "mp4", { size: number(embed.video.size), codec: "h264", height: null })], { width: number(width), height: number(height), thumb: still, picture: still }));
  }
  if (!home || !items.length) throw new Refused("This post has no video or pictures of its own.");
  return { site: "Bluesky", title, uploader: plain(post.author?.displayName || post.author?.handle, 60), items, post: items.length > 1, note: null };
};

// -- Mastodon and PeerTube, which run on thousands of servers -------------------------

const mastodon: Reader = async (url, signal) => {
  const id = /^\/(?:@[^/]+|users\/[^/]+\/statuses|web\/statuses)\/(\d{8,})\/?$/.exec(url.pathname)?.[1];
  if (!id) return null;
  const post = await json(`https://${url.host}/api/v1/statuses/${id}`, signal);
  const status = post.reblog ?? post;
  if (!Array.isArray(status.media_attachments)) throw new Failed("This is not a post that DROP can read here.", "app");
  const title = plain(status.spoiler_text, 90) ?? plain(status.content, 90) ?? "Post";
  const items = status.media_attachments.flatMap((media: Any): Item[] => {
    const link = safe(media.url);
    const kind: ItemKind | undefined = ({ image: "image", video: "video", gifv: "gif", audio: "audio" } as Record<string, ItemKind>)[media.type];
    const ext = extension(media.url ?? "");
    if (!link || !kind || !kindOf(ext)) return [];
    const { width, height, duration, frame_rate: rate } = media.meta?.original ?? {};
    const clip = kind === "gif" && (number(duration) ?? 0) > SHORT ? "video" : kind;
    const [frames, per] = String(rate ?? "").split("/").map(Number);
    const still = media.preview_url && media.preview_url !== media.url ? safe(media.preview_url) : null;
    return [item(kind === "image" && ext === "gif" ? "gif" : clip, plain(media.description) ?? title, [file(link, ext, { height: kind === "image" || kind === "audio" ? null : Math.min(number(width) ?? 0, number(height) ?? 0) || null, fps: kind === "image" ? null : number(frames / (per || 1)), sound: kind === "video" || kind === "audio" })],
      { duration: number(duration), width: number(width), height: number(height), thumb: still, picture: kind === "image" ? null : still, key: String(media.id ?? media.url) })];
  });
  if (!items.length) throw new Refused("This post has no video, sound or pictures.");
  return { site: "Mastodon", title, uploader: plain(status.account?.display_name || status.account?.acct, 60), items, post: items.length > 1, note: null };
};

const peertube: Reader = async (url, signal) => {
  const id = /^\/(?:w|videos\/watch|videos\/embed)\/([\w-]{20,36})\/?$/.exec(url.pathname)?.[1];
  if (!id) return null;
  const video = await json(`https://${url.host}/api/v1/videos/${id}`, signal);
  if (video.isLive) throw new Refused("This is a live stream, which has no fixed length to save.");
  if (video.downloadEnabled !== true) throw new Refused("The owner of this video has turned downloads off.");
  const copies: Any[] = [...(video.files ?? []), ...(video.streamingPlaylists ?? []).flatMap((list: Any) => list.files ?? [])].filter((copy) => safe(copy.fileUrl));
  const sounding = copies.filter((copy) => copy.hasAudio !== false && copy.hasVideo !== false && copy.resolution?.id !== 0);
  const sound = copies.find((copy) => copy.resolution?.id === 0 || (copy.hasVideo === false && copy.hasAudio));
  const describe = (copy: Any, link: string, size: number | null) => file(link, "mp4", {
    size, height: Math.min(number(copy.height) ?? 0, number(copy.width) ?? 0) || number(copy.resolution?.id), fps: number(copy.fps), codec: null, original: false,
  });
  const variants = sounding.map((copy) => describe(copy, safe(copy.fileUrl)!, number(copy.size)));
  // Newer servers may keep sound and picture apart. They join the two on request.
  if (!variants.length) for (const copy of copies) if (copy.hasVideo !== false && copy.resolution?.id !== 0)
    variants.push(describe(copy, `https://${url.host}/download/videos/generate/${video.uuid}?videoFileIds=${copy.id}${sound ? `&videoFileIds=${sound.id}` : ""}`, (number(copy.size) ?? 0) + (number(sound?.size) ?? 0) || null));
  if (sound) variants.push(file(safe(sound.fileUrl)!, "m4a", { size: number(sound.size), video: false, original: false }));
  if (!variants.length) throw new Refused("This video offers no file to download.");
  const largest = [...variants].sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0];
  const still = safe(video.previewPath ? `https://${url.host}${video.previewPath}` : video.thumbnailPath ? `https://${url.host}${video.thumbnailPath}` : video.thumbnails?.at?.(-1)?.fileUrl);
  return {
    site: "PeerTube", title: plain(video.name) ?? "Video", uploader: plain(video.channel?.displayName ?? video.account?.displayName, 60), post: false, note: null,
    items: [item(variants.some((variant) => variant.video) ? "video" : "audio", plain(video.name) ?? "Video", variants, { duration: number(video.duration), height: largest.height, thumb: still, picture: still })],
  };
};

// -- a link to the file itself --------------------------------------------------------

const TYPES: Record<string, string> = { "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/x-matroska": "mkv", "video/ogg": "ogv", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/ogg": "ogg", "audio/opus": "opus", "audio/flac": "flac", "audio/x-flac": "flac", "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif", "image/bmp": "bmp" };

const direct: Reader = async (url, signal) => {
  let response: Response;
  try { response = await get(url.href, signal); } catch (error) {
    if (signal.aborted || !(error instanceof Failed) || error.code || navigator.onLine === false) throw error;
    throw (await keepsPagesOut(url.href)) ? new Failed(`${url.hostname} does not let web pages read its files.`, "app") : error;
  }
  const type = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const size = response.headers.get("content-encoding") ? null : number(response.headers.get("content-length"));
  const name = decode(url.pathname.split("/").pop() || url.hostname);
  if (!response.ok) { void response.body?.cancel(); throw refusal(response.status, url.hostname); }
  if (/^text\/html|xhtml/.test(type)) { void response.body?.cancel(); throw new Failed(`This website cannot find media on pages of ${url.hostname}.`, "app"); }
  // The first bytes decide. The rest of the file is not wanted yet.
  const reader = response.body!.getReader();
  let head = new Uint8Array(0);
  for (let next = await reader.read(); !next.done; next = await reader.read()) { head = new Uint8Array([...head, ...next.value.subarray(0, 256)]); if (head.length >= 256) break; }
  void reader.cancel().catch(() => undefined);
  const what = sniff(head);
  if (!what) throw /mpegurl|dash\+xml/.test(type) ? new Failed("This is a stream in many small pieces, which this website cannot save.", "app") : new Refused("This link does not lead to a video, sound or picture that DROP knows.");
  const named = extension(name);
  const ext = kindOf(named) === what.kind ? named : TYPES[type] && kindOf(TYPES[type]) === what.kind ? TYPES[type] : what.ext;
  const kind = what.ext === "gif" ? "gif" : what.kind;
  const title = name.replace(/\.[a-z\d]{2,5}$/i, "") || url.hostname;
  return { site: url.hostname.replace(/^www\./, ""), title, uploader: null, post: false, note: null, items: [item(kind, title, [file(url.href, ext, { size })], { thumb: what.kind === "image" ? url.href : null })] };
};

/** Kinds without a decoder in the browser. Converting them takes about as long as watching them. */
export const AWKWARD = new Set(["ogv", "avi", "wmv", "flv", "mpg", "mpeg", "ts"]);

/** Leaves out what a browser cannot reasonably handle, as long as something else remains, and says so. */
export function manageable(items: Item[]): string | null {
  let note: string | null = null;
  const without = (of: Item, bad: (variant: Variant) => boolean, say: (left: Variant) => string) => {
    const good = of.variants.filter((variant) => !bad(variant));
    if (good.length === of.variants.length || !good.some((variant) => variant.video)) return;
    const left = of.variants.filter(bad).sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0];
    if ((left.height ?? 0) > Math.max(...good.map((variant) => variant.height ?? 0))) note = say(left);
    of.variants = good;
  };
  for (const one of items) if (one.kind === "video") {
    without(one, (variant) => (variant.size ?? 0) > MOST, (left) => `The ${left.height}p version has ${bytes(left.size)}, which is too large for a browser.`);
    if ((one.duration ?? 0) > 120) without(one, (variant) => variant.video && AWKWARD.has(variant.ext), (left) => `The ${left.height}p version is ${left.ext.toUpperCase()}, which takes too long to convert in a browser.`);
  }
  return note;
}

export async function find(link: string, signal: AbortSignal): Promise<Found> {
  const url = publicUrl(link);
  const shut = keepsOut(url.href);
  if (shut) throw new Refused(`${shut} does not let DROP read its media.`);
  for (const read of [commons, archive, bluesky, mastodon, peertube, direct]) {
    const found = await read(url, signal).catch((error) => { throw error instanceof TypeError && !signal.aborted ? new Failed(`${url.hostname} sent an answer that DROP does not understand.`) : error; });
    if (found) found.note = [found.note, manageable(found.items)].filter(Boolean).join(" ") || null;
    if (found) return { ...found, url: url.href, total: found.total ?? found.items.length };
  }
  throw new Refused("There is no media behind this link.");
}
