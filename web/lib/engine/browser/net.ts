import { bytes } from "../../format";
import { pictureType } from "./pictures";
import { Refused, type Progress } from "./plan";

/*
 * Everything that talks to other sites. It only runs in the worker, so the page itself can stay locked to its own address.
 * Requests carry no cookies and no referrer. The other site still sees the visitor's IP address, as with any visit.
 */

/** "app" is something only DROP on a computer can do. "expired" may work with a fresh address. */
export class Failed extends Refused {
  constructor(message: string, readonly code: "app" | "expired" | null = null) { super(message); }
}

/** More than this is too much for a browser tab, and for the free services that hand it out. */
export const MOST = 2 * 1024 ** 3;
const MOST_IN_MEMORY = 400 * 1024 ** 2;
const ANSWER_WITHIN = 20_000;
const PAUSE_AT_MOST = 30_000;

const PRIVATE_V4 = /^(0|10|127)\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|^192\.0\.[02]\.|^198\.(1[89]|51)\.|^203\.0\.|^(22[4-9]|2[3-5]\d)\./;

/** An address on the public web, or an explanation. A page must never be a way into somebody's home network. */
export function publicUrl(text: string): URL {
  let url: URL;
  try { url = new URL(/^[a-z][\w+.-]*:/i.test(text) && !/^[\w.-]+:\d/.test(text) ? text : `https://${text}`); } catch { throw new Refused("That does not look like a link."); }
  if (url.protocol === "http:") url = new URL(url.href.replace(/^http:/, "https:"));
  const host = url.hostname.replace(/\.$/, "");
  if (url.protocol !== "https:" || url.username || url.password || url.port) throw new Refused("Only ordinary web links work here.");
  if (host.startsWith("[") || !host.includes(".") || /\.(localhost|local|internal|lan|home|arpa|onion)$/.test(host) || (/^[\d.]+$/.test(host) && PRIVATE_V4.test(host))) throw new Refused("This link leads into a private network, not to the public web.");
  return url;
}

/** Waits for the start of an answer. The body can then take as long as it keeps coming. */
export async function get(link: string, signal?: AbortSignal, init: RequestInit = {}): Promise<Response> {
  const url = publicUrl(link);
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), ANSWER_WITHIN);
  let response: Response;
  try {
    response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", ...init, signal: signal ? AbortSignal.any([signal, late.signal]) : late.signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (late.signal.aborted) throw new Failed(`${url.hostname} did not answer. Try again in a moment.`);
    throw navigator.onLine === false ? new Failed("You are offline. Links need an internet connection.") : new Failed(`${url.hostname} could not be reached. Check your connection and try again.`);
  } finally {
    clearTimeout(timer);
  }
  // The browser follows redirects by itself, so where they ended is checked before anything is read.
  try { if (response.url) publicUrl(response.url); } catch (error) { void response.body?.cancel(); throw error; }
  return response;
}

/** Whether a site exists but keeps web pages out. Without its permission a page cannot tell that apart from a broken connection. */
export async function keepsPagesOut(url: string): Promise<boolean> {
  return fetch(url, { method: "HEAD", mode: "no-cors", credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(8000) }).then(() => true, () => false);
}

export function refusal(status: number, host: string): Failed {
  if (status === 429 || status === 503) return new Failed(`${host} is busy. Try again in a minute.`);
  if (status === 404 || status === 410) return new Failed("This was not found. It may have been deleted, or it is private.", "expired");
  if (status === 401 || status === 403) return new Failed(`${host} does not show this to everyone.`, "expired");
  return new Failed(`${host} answered with an error (${status}). Try again later.`);
}

export interface Kind { kind: "video" | "audio" | "image"; ext: string }

/** What a file is, from its first bytes. Names and announced types prove nothing, and a web page must never be saved as a video. */
export function sniff(head: Uint8Array): Kind | null {
  const text = String.fromCharCode(...head.subarray(0, 256));
  const picture = pictureType(head);
  if (picture) return { kind: "image", ext: picture };
  if (text.slice(4, 8) === "ftyp") return text.slice(8, 11) === "M4A" || text.slice(8, 11) === "M4B" ? { kind: "audio", ext: "m4a" } : { kind: "video", ext: text.slice(8, 10) === "qt" ? "mov" : "mp4" };
  if (/^(moov|mdat|wide|free|skip)/.test(text.slice(4, 8))) return { kind: "video", ext: "mov" };
  if (text.startsWith("\x1a\x45\xdf\xa3")) return { kind: "video", ext: text.includes("webm") ? "webm" : "mkv" };
  if (text.startsWith("OggS")) return { kind: text.includes("theora") ? "video" : "audio", ext: text.includes("theora") ? "ogv" : text.includes("OpusHead") ? "opus" : "ogg" };
  if (text.startsWith("ID3") || (head[0] === 0xff && (head[1] & 0xe6) > 0xe0 && (head[1] & 0x06) !== 0)) return { kind: "audio", ext: "mp3" };
  if (text.startsWith("fLaC")) return { kind: "audio", ext: "flac" };
  if (text.startsWith("RIFF")) return text.slice(8, 12) === "WAVE" ? { kind: "audio", ext: "wav" } : text.slice(8, 11) === "AVI" ? { kind: "video", ext: "avi" } : null;
  if (head[0] === 0xff && (head[1] & 0xf6) === 0xf0) return { kind: "audio", ext: "aac" };
  if (text.startsWith("FLV")) return { kind: "video", ext: "flv" };
  if (text.startsWith("\x30\x26\xb2\x75\x8e\x66\xcf\x11")) return { kind: "video", ext: "wmv" };
  if (text.startsWith("\x00\x00\x01\xba") || text.startsWith("\x00\x00\x01\xb3")) return { kind: "video", ext: "mpg" };
  if (text.startsWith("FORM") && text.slice(8, 11) === "AIF") return { kind: "audio", ext: "aiff" };
  if (head[0] === 0x47 && head.length > 188 && head[188] === 0x47) return { kind: "video", ext: "ts" };
  return null;
}

/** The whole answer, unless it is larger than expected. Announced sizes may be missing or wrong, so what arrives is counted. */
export async function whole(response: Response, most: number): Promise<Blob | null> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    size += next.value.length;
    if (size > most) { void reader.cancel().catch(() => undefined); return null; }
    parts.push(next.value);
  }
  return new Blob(parts);
}

export const headOf = async (file: Blob) => new Uint8Array(await file.slice(0, 256).arrayBuffer());

interface Access { truncate: (size: number) => void; write: (data: Uint8Array, options: { at: number }) => number; flush: () => void; close: () => void }

/** A file on the browser's private disk space, or null where that is not allowed. */
export async function scratchHandle(name: string): Promise<{ access: Access; file: () => Promise<File> } | null> {
  try {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("drop", { create: true });
    const handle = await folder.getFileHandle(name, { create: true });
    // Workers have this, but TypeScript only knows it from the worker library, which clashes with the page's.
    const access = await (handle as unknown as { createSyncAccessHandle: () => Promise<Access> }).createSyncAccessHandle();
    access.truncate(0);
    return { access, file: () => handle.getFile() };
  } catch {
    return null; // private windows may refuse
  }
}

const NO_ROOM = "There is not enough free space in this browser. Remove finished files, or choose a lower quality.";

/** Copies a file from the web to the disk while it arrives, so its size does not matter for memory. */
export async function download(link: string, scratch: string, report: (progress: Progress) => void, expected: number | null = null): Promise<{ file: Blob; what: Kind }> {
  const { hostname } = publicUrl(link);
  const tooLarge = new Refused(`This file is larger than the ${bytes(MOST)} that DROP can handle in a browser.`);
  if (expected && expected > MOST) throw tooLarge;
  const stop = new AbortController();
  const response = await get(link, stop.signal);
  if (!response.ok || !response.body) { stop.abort(); throw refusal(response.status, hostname); }
  // A compressed transfer announces its compressed size.
  const announced = response.headers.get("content-encoding") ? null : Number(response.headers.get("content-length")) || null;
  const total = announced ?? expected;
  if (announced && announced > MOST) { stop.abort(); throw tooLarge; }
  const room = await navigator.storage?.estimate?.().catch(() => null);
  if (total && room?.quota && room.quota - (room.usage ?? 0) < total * 1.05) { stop.abort(); throw new Refused(NO_ROOM); }

  const disk = await scratchHandle(scratch);
  const most = disk ? MOST : MOST_IN_MEMORY;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const reader = response.body.getReader();
  const began = performance.now();
  let what: Kind | null = null;
  let start = new Uint8Array(0);
  let received = 0;
  let told = 0;
  try {
    for (;;) {
      let timer = 0 as unknown as ReturnType<typeof setTimeout>;
      const quiet = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Failed(`${hostname} stopped sending. Try again.`)), PAUSE_AT_MOST); });
      const next = await Promise.race([reader.read(), quiet]).catch((error) => { throw error instanceof Refused ? error : new Failed(navigator.onLine === false ? "The connection was lost. Try again when you are online." : `The connection to ${hostname} broke off. Try again.`); }).finally(() => clearTimeout(timer));
      if (next.done) break;
      if (!what && start.length < 256) { // decide before a wrong file has been fetched in full
        start = new Uint8Array([...start, ...next.value.subarray(0, 256)]);
        if (start.length >= 256) what = sniff(start); // less could mistake a video for a recording
        if (!what && start.length >= 256) throw new Refused(`${hostname} did not send a video, sound or picture that DROP knows.`);
      }
      if (received + next.value.length > most) throw disk ? tooLarge : new Refused(NO_ROOM);
      if (disk) {
        let written = 0; // it may take only a part, without an error
        try { while (written < next.value.length) { const more = disk.access.write(next.value.subarray(written), { at: received + written }); if (!more) break; written += more; } } catch { /* full */ }
        if (written < next.value.length) throw new Refused(NO_ROOM);
      } else parts.push(next.value);
      received += next.value.length;
      const now = performance.now();
      if (now - told > 150) {
        told = now;
        const speed = now - began > 700 ? received / ((now - began) / 1000) : null;
        report({ phase: "downloading", percent: total ? Math.min(99.9, (received / total) * 100) : null, received, total: total ?? undefined, speed, eta: speed && total ? Math.max(0, (total - received) / speed) : null });
      }
    }
    what ??= sniff(start); // a very small file
    if (!what) throw new Refused(received ? `${hostname} did not send a video, sound or picture that DROP knows.` : `${hostname} sent an empty file.`);
    disk?.access.flush();
  } catch (error) {
    stop.abort();
    throw error;
  } finally {
    disk?.access.close();
  }
  return { file: disk ? await disk.file() : new Blob(parts), what };
}
