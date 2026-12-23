import type { Codec, Job, JobOptions, Media } from "../../types";
import { ApiError, type Engine, type Listener } from "../types";
import type { Answer, Ask, Facts, Progress } from "./plan";

/*
 * Converts files inside the page. Nothing is uploaded: the worker reads the file straight from the disk, and the
 * result stays in this browser until it is saved or the tab closes.
 */

interface Source { file: File; facts: Facts; thumb: string | null }
interface Entry { job: Job; source: Source; urls: string[]; stop: (() => void) | null; began: number; /** Its file on the browser's disk space. */ scratch: string }

const FAILED = "The browser stopped this conversion, most likely because it ran out of memory. DROP on your computer can convert it.";

export function browserEngine(): Engine {
  const sources = new Map<string, Source>();
  const entries = new Map<string, Entry>();
  const listeners = new Set<Listener>();
  // Files on the browser's private disk space carry the name of the tab, so tabs do not delete each other's.
  const tab = Math.random().toString(36).slice(2);
  let codecs: Codec[] | null = null;
  let reader: Worker | null = null;
  let reading: Promise<unknown> = Promise.resolve();
  let count = 0;

  const start = () => new Worker(process.env.NEXT_PUBLIC_DROP_WORKER!, { type: "module" }); // built by site/build.mjs

  /** Sends one question to a worker and waits for its answer. */
  const ask = <T extends Answer["type"]>(worker: Worker, question: Ask, type: T, onProgress?: (progress: Progress) => void) =>
    new Promise<Extract<Answer, { type: T }>>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<Answer>) => {
        if (data.type === "progress") onProgress?.(data.progress);
        else if (data.type === "error") reject(new ApiError("browser", data.message));
        else if (data.type === type) resolve(data as Extract<Answer, { type: T }>);
      };
      worker.onerror = (event) => { console.error(event.message, event.filename, event.lineno); reject(new ApiError("browser", FAILED)); };
      worker.postMessage(question);
    });

  const now = () => Date.now() / 1000;
  const list = () => [...entries.values()].map((entry) => entry.job);
  const update = (entry: Entry, change: Partial<Job>) => {
    entry.job = { ...entry.job, ...change };
    listeners.forEach((listener) => listener.change([entry.job], []));
    return entry.job;
  };
  const scratch = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("drop", { create: true });
  const forgetFiles = (entry: Entry) => {
    entry.urls.forEach((url) => URL.revokeObjectURL(url));
    entry.urls = [];
    const { scratch: name } = entry; // the next attempt gets another file, because removing this one takes a moment
    void scratch().then((folder) => folder.removeEntry(name)).catch(() => undefined);
  };

  /** One at a time. A conversion already uses all the hardware there is. */
  const next = () => {
    if ([...entries.values()].some((entry) => entry.job.status === "running")) return;
    const waiting = [...entries.values()].find((entry) => entry.job.status === "queued");
    if (waiting) void run(waiting);
  };

  const run = async (entry: Entry) => {
    const { options, title } = entry.job;
    entry.scratch = `${tab}-${++count}`;
    const worker = start();
    let stopped = false;
    entry.stop = () => { stopped = true; worker.terminate(); };
    entry.began = 0;
    update(entry, { status: "running", progress: { phase: "converting", percent: null } });
    try {
      const { made } = await ask(worker, { type: "make", file: entry.source.file, facts: entry.source.facts, options, name: title, scratch: entry.scratch }, "made", (progress) => {
        if (stopped) return;
        if (progress.phase === "converting" && !entry.began) entry.began = now();
        const spent = now() - entry.began;
        const eta = progress.phase === "converting" && progress.percent && progress.percent > 3 && spent > 2 ? (spent / progress.percent) * (100 - progress.percent) : null;
        update(entry, { progress: { ...progress, eta } });
      });
      // Firefox shows WEBP files itself and may not save them, so they go out as plain data.
      entry.urls = made.files.map(({ blob }) => URL.createObjectURL(blob.type === "image/webp" ? blob.slice(0, blob.size, "application/octet-stream") : blob));
      update(entry, { status: "done", progress: null, finished_at: now(), files_available: true, warnings: made.warnings, files: made.files.map((file, position) => ({ position, name: file.name, size: file.blob.size, kind: file.kind })) });
    } catch (error) {
      if (!stopped) update(entry, { status: "failed", progress: null, finished_at: now(), error_message: error instanceof ApiError ? error.message : FAILED });
    } finally {
      if (!stopped) { worker.terminate(); entry.stop = null; next(); }
    }
  };

  const find = (id: string) => {
    const entry = entries.get(id);
    if (!entry) throw new ApiError("gone", "This file is no longer here. Add it again.");
    return entry;
  };
  const drop = (id: string) => {
    const entry = entries.get(id);
    if (!entry) return;
    entry.stop?.();
    forgetFiles(entry);
    entries.delete(id);
  };

  if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", (event) => { if (list().some((job) => job.status === "running" || job.status === "queued")) event.preventDefault(); });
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

  return {
    links: false,
    probe: () => Promise.reject(new ApiError("links", "Links need DROP on your computer.")),

    upload: (file, onProgress, signal) => {
      const turn = reading.then(async (): Promise<Media> => {
        const abort = new DOMException("Aborted", "AbortError");
        if (signal.aborted) throw abort;
        reader ??= start();
        const worker = reader;
        const cancelled = new Promise<never>((_, reject) => signal.addEventListener("abort", () => { worker.terminate(); reader = null; reject(abort); }, { once: true }));
        onProgress(100);
        try {
          const answer = await Promise.race([ask(worker, { type: "read", file, codecs }, "read", (progress) => progress.percent !== null && onProgress(progress.percent)), cancelled]);
          codecs = answer.codecs;
          const id = `local-${tab}-${++count}`;
          const { media, facts, thumb } = answer.read;
          sources.set(id, { file, facts, thumb: thumb && URL.createObjectURL(thumb) });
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
    createJobs: async (items, options: JobOptions) => {
      const created = items.map((item): Entry => {
        const source = sources.get(item.upload_id ?? "");
        if (!source) throw new ApiError("gone", "This file is no longer here. Add it again.");
        const { facts, thumb } = source;
        // "auto" keeps each kind of file in its most common format.
        const chosen: JobOptions = options.mode !== "auto" ? options
          : facts.reader === "picture" ? { mode: "image", container: "jpg", image_quality: 90 } : facts.reader === "gif" ? { mode: "video", container: "gif" }
          : facts.vcodec ? { mode: "video", container: "mp4", embed_metadata: true } : { mode: "audio", container: "mp3", embed_metadata: true };
        return { source, urls: [], stop: null, began: 0, scratch: "", job: {
          id: `local-${tab}-job-${++count}`, url: null, title: item.title ?? "File", uploader: null, site: null, duration: facts.duration, options: chosen, status: "queued", error_code: null, error_message: null,
          warnings: [], has_thumb: Boolean(thumb), files_available: false, created_at: now() + count / 1e6, finished_at: null, expires_at: null, files: [], progress: null,
        } };
      });
      created.forEach((entry) => entries.set(entry.job.id, entry));
      queueMicrotask(next);
      return { jobs: created.map((entry) => entry.job) };
    },
    cancel: async (id) => {
      const entry = find(id);
      entry.stop?.();
      entry.stop = null;
      const job = update(entry, { status: "cancelled", progress: null, finished_at: now() });
      next();
      return job;
    },
    retry: async (id) => {
      const entry = find(id);
      forgetFiles(entry);
      const job = update(entry, { status: "queued", progress: null, error_message: null, warnings: [], files: [], files_available: false, finished_at: null });
      queueMicrotask(next);
      return job;
    },
    remove: async (id) => { drop(id); next(); },
    dismissFinished: async () => list().filter((job) => job.finished_at).forEach((job) => drop(job.id)),
    listen: (listener) => {
      listeners.add(listener);
      // Not at once, because the caller is still setting itself up.
      queueMicrotask(() => listeners.has(listener) && listener.snapshot(list()));
      return () => listeners.delete(listener);
    },
    health: async () => null,
    fileUrl: (jobId, position) => entries.get(jobId)?.urls[position] ?? "",
    archiveUrl: () => "", // every file is a job of its own here
    jobThumb: (jobId) => entries.get(jobId)?.source.thumb ?? "",
    probeThumb: (probeId) => sources.get(probeId)?.thumb ?? "",
  };
}
