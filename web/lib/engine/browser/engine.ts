import { USED } from "../../hosted";
import { needsApp } from "../../sites";
import type { Codec, Job, JobItem, JobOptions, Media } from "../../types";
import { ApiError, type Engine, type Listener } from "../types";
import { keepAwake } from "./awake";
import { suited } from "./choose";
import type { Found } from "./links";
import { MOST_IN_ZIP } from "./zip";
import { safeName, type Answer, type Ask, type Facts, type Progress } from "./plan";

/*
 * Does all the work inside the page. Files are read straight from the disk and never sent anywhere. Links are fetched
 * from the site that has them, without a DROP server in between. Results stay in this browser until they are saved or
 * the tab closes.
 */

interface Local { file: File; facts: Facts }
interface Linked { url: string; found: Found | null; /** When its addresses were handed out. */ at: number; picks: number[] | null }
interface Entry {
  job: Job; local: Local | null; linked: Linked | null; thumb: string | null; urls: string[]; zip: string | null;
  /** The current attempt. Cancel and Retry replace it, and an old one then has no say any more. */
  run: { workers: Set<Worker>; over: boolean; /** Ends whatever it waits for. A closed worker never answers. */ end: () => void } | null;
  /** Its files on the browser's disk space. */ scratch: string[];
}
interface Output { name: string; blob: Blob; kind: "media" | "thumbnail" }

const FAILED = "The browser stopped this conversion, most likely because it ran out of memory. DROP on your computer can convert it.";
/** Some sites hand out addresses that stop working after a while. */
const FRESH_FOR = 10 * 60_000;

/** Lets a few through at a time, in order. */
function gate(places: number) {
  const line: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (places > 0) places -= 1; else await new Promise<void>((go) => line.push(go));
    try { return await work(); } finally { const next = line.shift(); if (next) next(); else places += 1; }
  };
}

export function browserEngine(): Engine {
  const sources = new Map<string, { local: Local | null; found: Found | null; at: number; thumbs: (string | null)[] }>();
  const entries = new Map<string, Entry>();
  const listeners = new Set<Listener>();
  // Files on the browser's private disk space carry the name of the tab, so tabs do not delete each other's.
  const tab = Math.random().toString(36).slice(2);
  let codecs: Codec[] | null = null;
  let reader: Worker | null = null;
  let reading: Promise<unknown> = Promise.resolve();
  let count = 0;
  // Networks are slow and can be shared. A conversion already uses all the hardware there is.
  const network = gate(3);
  const hardware = gate(1);

  const start = () => new Worker(process.env.NEXT_PUBLIC_DROP_WORKER!, { type: "module" }); // built by site/build.mjs

  /** Sends one question to a worker and waits for its answer. */
  const ask = <T extends Answer["type"]>(worker: Worker, question: Ask, type: T, onProgress?: (progress: Progress) => void) =>
    new Promise<Extract<Answer, { type: T }>>((resolve, reject) => {
      if (question.type !== "codecs") window.dispatchEvent(new Event(USED)); // that one only warms up
      worker.onmessage = ({ data }: MessageEvent<Answer>) => {
        if (data.type === "progress") onProgress?.(data.progress);
        else if (data.type === "error") reject(new ApiError(data.code ?? "browser", data.message));
        else if (data.type === type) resolve(data as Extract<Answer, { type: T }>);
      };
      worker.onerror = (event) => { console.error(event.message, event.filename, event.lineno); reject(new ApiError("browser", FAILED)); };
      worker.postMessage(question);
    });

  const now = () => Date.now() / 1000;
  const list = () => [...entries.values()].map((entry) => entry.job);
  const busy = () => list().some((job) => job.status === "running" || job.status === "queued");
  const awake = typeof window === "undefined" ? () => undefined : keepAwake(busy);
  const update = (entry: Entry, change: Partial<Job>) => {
    entry.job = { ...entry.job, ...change };
    if (change.status) awake();
    listeners.forEach((listener) => listener.change([entry.job], []));
    return entry.job;
  };
  const scratch = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("drop", { create: true });
  const wipe = (names: string[]) => { if (names.length) void scratch().then((folder) => Promise.all(names.map((name) => folder.removeEntry(name).catch(() => undefined)))).catch(() => undefined); };
  const forgetFiles = (entry: Entry) => {
    [...entry.urls, entry.zip].forEach((url) => url && URL.revokeObjectURL(url));
    entry.urls = [];
    entry.zip = null;
    wipe(entry.scratch); // the next attempt gets other files, because removing these takes a moment
    entry.scratch = [];
  };
  const stop = (entry: Entry) => {
    if (!entry.run) return;
    entry.run.over = true;
    entry.run.workers.forEach((worker) => worker.terminate());
    entry.run.end();
    entry.run = null;
  };

  const run = async (entry: Entry) => {
    const { options } = entry.job;
    const OVER = new Error("over");
    let end = () => {};
    const ended = new Promise<never>((_, reject) => { end = () => reject(OVER); });
    ended.catch(() => undefined);
    const mine = entry.run = { workers: new Set<Worker>(), over: false, end };
    const alive = () => { if (mine.over) throw OVER; };
    /** One worker for one question, so its memory is given back and Cancel is immediate. */
    const once = async <T extends Answer["type"]>(question: Ask, type: T, onProgress?: (progress: Progress) => void) => {
      alive();
      const worker = start();
      mine.workers.add(worker);
      try { return await Promise.race([ended, ask(worker, question, type, (progress) => !mine.over && onProgress?.(progress))]); } finally { mine.workers.delete(worker); worker.terminate(); }
    };
    const show = (progress: Job["progress"]) => { alive(); update(entry, { status: "running", progress }); };
    const space = () => { const name = `${tab}-${++count}`; entry.scratch.push(name); return name; };

    const convert = async (file: File, facts: Facts | null, how: JobOptions, name: string, more: { place?: object; about?: Extract<Ask, { type: "make" }>["about"] } = {}): Promise<{ files: Output[]; warnings: string[] }> => hardware(async () => {
      let began = 0;
      show({ phase: "converting", percent: null, ...more.place });
      const { made } = await once({ type: "make", file, facts, options: how, name, scratch: space(), about: more.about }, "made", (progress) => {
        if (progress.phase === "converting" && !began) began = now();
        const spent = now() - began;
        const eta = progress.phase === "converting" && progress.percent && progress.percent > 3 && spent > 2 ? (spent / progress.percent) * (100 - progress.percent) : null;
        show({ ...progress, eta, ...more.place });
      });
      return made;
    });

    /** picks point at items of the old list, which may have changed since. They move along with what was chosen, and 0 is gone. */
    const lookUp = async (linked: Linked, picks: number[]) => {
      const before = linked.found?.items;
      const { found } = await once({ type: "find", link: linked.url, preview: false, codecs: ["h264"] }, "found");
      Object.assign(linked, { found, at: Date.now() });
      const alone = before?.length === 1 && found.items.length === 1;
      if (before && !alone) picks.forEach((pick, i) => { const key = before[pick - 1]?.key; picks[i] = key ? found.items.findIndex((item) => item.key === key) + 1 : 0; });
      return found;
    };

    const follow = async (linked: Linked): Promise<{ files: Output[]; warnings: string[] }> => {
      if (!linked.found || Date.now() - linked.at > FRESH_FOR) await network(async () => { show({ phase: "starting", percent: null }); await lookUp(linked, linked.picks ?? []); update(entry, { status: "queued", progress: null }); });
      const found = linked.found!;
      if (!linked.picks) update(entry, { title: found.title, uploader: found.uploader, site: found.site, duration: found.items.length === 1 ? found.items[0].duration : null });
      const picks = linked.picks ?? suited(found.items, options.mode, options.frame_at != null);
      if (!picks.length) throw new ApiError("empty", options.mode === "audio" ? "This has no sound." : options.mode === "video" ? "There is no video in this." : "There is no picture in this.");
      const files: Output[] = [];
      const warnings: string[] = [];
      let problem: unknown = null;
      let size = 0;
      for (let i = 0; i < picks.length; i++) {
        const many = picks.length > 1;
        const place = many ? { item: i + 1, count: picks.length } : {};
        const item = () => linked.found!.items[picks[i] - 1];
        const name = many ? `${entry.job.title.slice(0, 80).replace(/…$/, "")} - ${String(i + 1).padStart(2, "0")}${item()?.named ? ` ${item().title}` : ""}` : entry.job.title.replace(/…$/, "");
        try {
          const got = await network(async () => {
            const bring = () => { if (!item()) throw new ApiError("gone", "This is no longer there."); const room = space(); show({ phase: "downloading", percent: null, ...place }); return once({ type: "get", item: item(), options, name, scratch: room }, "got", (progress) => show({ ...progress, ...place })); };
            try { return (await bring()).got; } catch (error) {
              // The address may just have run out. Ask the site for a new one, once.
              if (!(error instanceof ApiError) || error.code !== "expired" || Date.now() - linked.at < 5000) throw error;
              await lookUp(linked, picks);
              return (await bring()).got;
            }
          });
          alive();
          size += got.name ? got.file.size : 0;
          if (many && size > MOST_IN_ZIP) { warnings.push(`${picks.length - i} of ${picks.length} did not fit into one ZIP. Select fewer at a time.`); break; }
          if (got.name) {
            files.push({ name: got.name, blob: got.file, kind: "media" });
            if (options.thumbnail && got.cover) files.push({ name: got.name.replace(/\.\w+$/, `.${got.cover.type.split("/")[1].replace("jpeg", "jpg")}`), blob: got.cover, kind: "thumbnail" });
          } else {
            const loaded = entry.scratch.at(-1)!;
            const how = options.mode === "image" && options.container === "original" && options.frame_at == null ? { ...options, container: ["jpg", "png", "webp"].includes(got.ext) ? got.ext : "png" } : options;
            const made = await convert(new File([got.file], `source.${got.ext}`), null, how, name, { place, about: { title: many ? item()?.title ?? null : entry.job.title, artist: found.uploader, cover: got.cover } });
            size += made.files.reduce((sum, one) => sum + one.blob.size, 0);
            if (many && size > MOST_IN_ZIP) { warnings.push(`${picks.length - i} of ${picks.length} did not fit into one ZIP. Select fewer at a time.`); break; }
            files.push(...made.files);
            warnings.push(...made.warnings);
            wipe([loaded]); // only the result is needed from here on
          }
        } catch (error) {
          alive();
          if (!many) throw error;
          problem = error;
          warnings.push(`${item()?.title ?? `Item ${i + 1}`}: ${error instanceof ApiError ? error.message : FAILED}`);
        }
      }
      if (!files.length) throw problem;
      return { files, warnings: warnings.length > 4 ? [...warnings.slice(0, 3), `${warnings.length - 3} more could not be saved.`] : warnings };
    };

    try {
      const { files, warnings } = entry.linked ? await follow(entry.linked) : await convert(entry.local!.file, entry.local!.facts, options, entry.job.title);
      alive();
      if (files.filter((file) => file.kind === "media").length > 1) {
        show({ phase: "finishing", percent: null });
        const { blob } = await once({ type: "zip", files }, "zipped");
        alive();
        entry.zip = URL.createObjectURL(blob);
      }
      entry.urls = files.map((file) => URL.createObjectURL(file.blob));
      entry.run = null;
      update(entry, { status: "done", progress: null, finished_at: now(), files_available: true, warnings, files: files.map((file, position) => ({ position, name: file.name, size: file.blob.size, kind: file.kind })) });
    } catch (error) {
      if (mine.over) return;
      entry.run = null;
      update(entry, { status: "failed", progress: null, finished_at: now(), error_message: error instanceof ApiError ? error.message : FAILED });
      wipe(entry.scratch.splice(0));
    }
  };

  /** "auto" keeps each kind of file in its most common format. */
  const usual = (facts: Facts, options: JobOptions): JobOptions => options.mode !== "auto" ? options
    : facts.reader === "picture" ? { mode: "image", container: "jpg", image_quality: 90 } : facts.reader === "gif" ? { mode: "video", container: "gif" }
    : facts.vcodec ? { mode: "video", container: "mp4", embed_metadata: true } : { mode: "audio", container: "mp3", embed_metadata: true };

  const find = (id: string) => {
    const entry = entries.get(id);
    if (!entry) throw new ApiError("gone", "This file is no longer here. Add it again.");
    return entry;
  };
  /** Previews that nothing shows any more. */
  const release = (thumbs: (string | null)[]) => {
    const used = new Set([...[...sources.values()].flatMap((source) => source.thumbs), ...[...entries.values()].map((entry) => entry.thumb)]);
    for (const thumb of thumbs) if (thumb && !used.has(thumb)) URL.revokeObjectURL(thumb);
  };
  /** The form asks for a link again after ten minutes, so what was read before that is not needed. The last few may still be on screen. */
  const tidy = () => {
    for (const [id, { at, local, thumbs }] of [...sources].filter(([, source]) => !source.local).slice(0, -5)) if (!local && Date.now() - at > 2 * FRESH_FOR) { sources.delete(id); release(thumbs); }
  };
  const drop = (id: string) => {
    const entry = entries.get(id);
    if (!entry) return;
    stop(entry);
    forgetFiles(entry);
    entries.delete(id);
    awake();
    release([entry.thumb]);
  };

  if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", (event) => { if (busy()) event.preventDefault(); });
    // Results of tabs that are gone. A lock lives exactly as long as its tab.
    if ("locks" in navigator && "storage" in navigator) {
      void navigator.locks.request(`drop-${tab}`, () => new Promise(() => undefined));
      void (async () => {
        const alive = new Set((await navigator.locks.query()).held?.map((lock) => lock.name));
        const folder = await scratch() as FileSystemDirectoryHandle & { keys: () => AsyncIterable<string> };
        for await (const name of folder.keys()) if (!alive.has(`drop-${name.split("-")[0]}`)) await folder.removeEntry(name).catch(() => undefined);
      })().catch(() => undefined);
    }
  }

  // Kept warm for the next link or file, because both should be answered at once.
  let spare: Worker | null = null;
  const quick = async <T extends Answer["type"]>(question: Ask, type: T, signal?: AbortSignal) => {
    const abort = new DOMException("Aborted", "AbortError");
    if (signal?.aborted) throw abort;
    const worker = spare ?? start();
    spare = null;
    try {
      const answer = await Promise.race([ask(worker, question, type), new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(abort), { once: true }))]);
      if (spare) worker.terminate(); else spare = worker;
      return answer;
    } catch (error) {
      worker.terminate();
      throw error;
    }
  };

  return {
    links: true,
    needsApp,
    ready: async () => (codecs ??= (await quick({ type: "codecs" }, "codecs")).codecs),

    probe: async (url, signal) => {
      const answer = await quick({ type: "find", link: url, preview: true, codecs }, "found", signal);
      codecs = answer.codecs;
      tidy();
      const id = `local-${tab}-${++count}`;
      sources.set(id, { local: null, found: answer.found, at: Date.now(), thumbs: answer.thumbs.map((thumb) => thumb && URL.createObjectURL(thumb)) });
      return { ...answer.media, probe_id: id, local: { codecs, play: null } };
    },

    upload: (file, onProgress, signal) => {
      const turn = reading.then(async (): Promise<Media> => {
        const abort = new DOMException("Aborted", "AbortError");
        if (signal.aborted) throw abort;
        if (!reader) { reader = spare ?? start(); spare = null; } // the spare one is already warm
        const worker = reader;
        const cancelled = new Promise<never>((_, reject) => signal.addEventListener("abort", () => { worker.terminate(); reader = null; reject(abort); }, { once: true }));
        onProgress(100);
        try {
          const answer = await Promise.race([ask(worker, { type: "read", file, codecs }, "read", (progress) => progress.percent !== null && onProgress(progress.percent)), cancelled]);
          codecs = answer.codecs;
          const id = `local-${tab}-${++count}`;
          const { media, facts, thumb } = answer.read;
          sources.set(id, { local: { file, facts }, found: null, at: 0, thumbs: [thumb && URL.createObjectURL(thumb)] });
          const play = media.kind === "video" || media.kind === "audio" ? URL.createObjectURL(file) : null;
          return { ...media, probe_id: id, upload_id: id, local: { codecs, play } };
        } catch (error) {
          if (reader === worker) { worker.terminate(); reader = null; }
          throw error;
        }
      });
      reading = turn.catch(() => undefined);
      return turn;
    },

    jobs: async () => ({ jobs: list() }),
    createJobs: async (items: JobItem[], options: JobOptions) => {
      const created = items.map((item): Entry => {
        const source = sources.get(item.upload_id ?? item.probe_id ?? "");
        if (!source && !item.url) throw new ApiError("gone", "This file is no longer here. Add it again.");
        const { local = null, found = null, thumbs = [] } = source ?? {};
        const one = found && (item.picks?.length === 1 ? found.items[item.picks[0] - 1] : found.items.length === 1 ? found.items[0] : null);
        const thumb = item.picks ? thumbs[item.picks[0] - 1] ?? null : thumbs[0] ?? null;
        return {
          local, linked: local ? null : { url: found?.url ?? item.url!, found, at: source?.at ?? 0, picks: item.picks ? [...item.picks] : (found ? found.items.map((_, i) => i + 1) : null) }, thumb, urls: [], zip: null, run: null, scratch: [],
          job: {
            id: `local-${tab}-job-${++count}`, url: item.url ?? null, title: item.title ?? found?.title ?? item.url ?? "File", uploader: found?.uploader ?? null, site: found?.site ?? null, duration: local ? local.facts.duration : one?.duration ?? null, options: local ? usual(local.facts, options) : options,
            status: "queued", error_code: null, error_message: null, warnings: [], has_thumb: Boolean(thumb), files_available: false, created_at: now() + count / 1e6, finished_at: null, expires_at: null, files: [], progress: null,
          },
        };
      });
      created.forEach((entry) => { entries.set(entry.job.id, entry); queueMicrotask(() => void run(entry)); });
      // The form is empty now, and the jobs have the files.
      for (const { upload_id: id } of items) if (id) { const thumbs = sources.get(id)?.thumbs ?? []; sources.delete(id); release(thumbs); }
      return { jobs: created.map((entry) => entry.job) };
    },
    cancel: async (id) => {
      const entry = find(id);
      if (!entry.run) return entry.job; // it was already done
      stop(entry);
      wipe(entry.scratch.splice(0));
      return update(entry, { status: "cancelled", progress: null, finished_at: now() });
    },
    retry: async (id) => {
      const entry = find(id);
      stop(entry);
      forgetFiles(entry);
      const job = update(entry, { status: "queued", progress: null, error_message: null, warnings: [], files: [], files_available: false, finished_at: null });
      queueMicrotask(() => void run(entry));
      return job;
    },
    remove: async (id) => drop(id),
    dismissFinished: async () => list().filter((job) => job.finished_at).forEach((job) => drop(job.id)),
    listen: (listener) => {
      listeners.add(listener);
      // Not at once, because the caller is still setting itself up.
      queueMicrotask(() => listeners.has(listener) && listener.snapshot(list()));
      return () => listeners.delete(listener);
    },
    health: async () => null,
    fileUrl: (jobId, position) => entries.get(jobId)?.urls[position] ?? "",
    archiveUrl: (jobId) => entries.get(jobId)?.zip ?? "",
    archiveName: (jobId) => `${safeName((entries.get(jobId)?.job.title ?? "Files").replace(/…$/, ""))}.zip`,
    jobThumb: (jobId) => entries.get(jobId)?.thumb ?? "",
    probeThumb: (probeId, item = 1) => sources.get(probeId)?.thumbs[item - 1] ?? "",
  };
}
