"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, archiveUrl, fileUrl, saveUrl } from "./api";
import type { Health, Job, JobItem, JobOptions } from "./types";

interface Queue {
  jobs: Job[];
  loaded: boolean;
}

interface Actions {
  /** Every action shows its result at once, then tells the server. If the server refuses, it is undone and the promise rejects. */
  add: (items: JobItem[], options: JobOptions) => Promise<void>;
  retry: (id: string) => Promise<void>;
  cancel: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  clearFinished: () => Promise<void>;
}

interface Status {
  online: boolean;
  health: Health | null;
  autoSave: boolean;
  setAutoSave: (on: boolean) => void;
  /** Counts additions, so the wordmark can react to each one. */
  drops: number;
  /** Unfinished downloads. */
  active: number;
}

// Separate, because progress arrives several times a second and must not redraw the form, the menus or the header.
const QueueContext = createContext<Queue | null>(null);
const ActionsContext = createContext<Actions | null>(null);
const StatusContext = createContext<Status | null>(null);
const AUTO_SAVE = "drop.autosave";

function use<T>(context: React.Context<T | null>): T {
  const value = useContext(context);
  if (!value) throw new Error("QueueProvider is missing");
  return value;
}
export const useQueue = () => use(QueueContext);
export const useQueueActions = () => use(ActionsContext);
export const useStatus = () => use(StatusContext);

const isActive = (job: Job) => job.status === "running" || job.status === "queued";

export function QueueProvider({ children }: { children: React.ReactNode }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [online, setOnline] = useState(true);
  const [health, setHealth] = useState<Health | null>(null);
  const [autoSave, setAutoSaveState] = useState(true);
  const [drops, setDrops] = useState(0);
  const latest = useRef<Job[]>([]);
  latest.current = jobs;
  // Only jobs started in this tab are saved by it, so a reload or second tab never saves twice.
  const mine = useRef(new Set<string>());
  // Jobs added since the last request for the whole queue, which its answer may not list yet.
  const recent = useRef(new Set<string>());
  // Rows taken away here before the server knows. Its older answers must not bring them back.
  const hidden = useRef(new Set<string>());
  // Status shown here before the server confirms it.
  const assumed = useRef(new Map<string, Job["status"]>());
  // Additions that the server has not confirmed yet.
  const creating = useRef(0);
  // Unknown downloads that arrive meanwhile. They may be the ones just added, which must not show up twice.
  const early = useRef(new Map<string, Job>());
  // The last request for each download. The next one waits for it, or a quick Cancel could overtake Retry.
  const line = useRef(new Map<string, Promise<unknown>>());
  const wake = useRef<() => void>(() => undefined);
  const autoSaveRef = useRef(true);

  useEffect(() => {
    const on = localStorage.getItem(AUTO_SAVE) !== "off";
    autoSaveRef.current = on;
    setAutoSaveState(on);
  }, []);

  const setAutoSave = useCallback((on: boolean) => {
    autoSaveRef.current = on;
    setAutoSaveState(on);
    localStorage.setItem(AUTO_SAVE, on ? "on" : "off");
  }, []);

  const merge = useCallback((updates: Job[], removed: string[] = []) => {
    for (const job of updates) {
      if (job.status === "done" && mine.current.delete(job.id) && autoSaveRef.current) {
        // Browsers block a burst of downloads, so a post with several files arrives as one ZIP.
        if (job.files.filter((file) => file.kind === "media").length > 1) saveUrl(archiveUrl(job.id));
        else job.files.forEach((file, i) => setTimeout(() => saveUrl(fileUrl(job.id, file.position), file.name), i * 400));
      }
    }
    const known = new Set(latest.current.map((job) => job.id));
    const shown = updates.filter((job) => {
      if (hidden.current.has(job.id)) return false;
      if (!creating.current || known.has(job.id)) return true;
      early.current.set(job.id, job);
      return false;
    }).map((job) => {
      const status = assumed.current.get(job.id);
      // The answer to an earlier Cancel must not undo a Retry.
      if (status === "queued" && !isActive(job)) return { ...job, status, progress: null, error_message: null, finished_at: null };
      // A cancelled download keeps running for a moment, until the server has stopped it.
      if (status === "cancelled" && !isActive(job)) assumed.current.delete(job.id);
      return status && isActive(job) ? { ...job, status, progress: null } : job;
    });
    setJobs((current) => {
      const next = new Map(current.map((job) => [job.id, job]));
      for (const job of shown) next.set(job.id, { ...job, key: next.get(job.id)?.key });
      for (const id of removed) next.delete(id);
      return [...next.values()].sort((a, b) => a.created_at - b.created_at);
    });
  }, []);

  useEffect(() => {
    // Live updates come as a stream. Some proxies and tunnels hold streams back, so without one DROP asks every now and then.
    let streamed = false;
    let streaming = false;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;

    const replace = (all: Job[]) => {
      merge(all);
      const listed = new Set(all.map((job) => job.id));
      setJobs((current) => current.filter((job) => listed.has(job.id) || recent.current.has(job.id) || job.id.startsWith("new-")));
      setLoaded(true);
      setOnline(true);
    };
    const refreshHealth = () => api.health().then(setHealth, () => undefined);

    const poll = async () => {
      clearTimeout(timer);
      if (stopped || streaming) return;
      let busy = false;
      recent.current.clear();
      try {
        const { jobs: all } = await api.jobs();
        if (stopped || streaming) return;
        replace(all);
        busy = all.some(isActive);
      } catch {
        if (!stopped && !streaming) setOnline(false);
      }
      if (!stopped) timer = setTimeout(poll, busy || recent.current.size ? 1000 : 3000);
    };

    const source = new EventSource("/api/events");
    source.addEventListener("snapshot", (event) => {
      streamed = streaming = true;
      clearTimeout(timer);
      recent.current.clear();
      replace((JSON.parse((event as MessageEvent<string>).data) as { jobs: Job[] }).jobs);
      void refreshHealth();
    });
    source.addEventListener("change", (event) => {
      const change = JSON.parse((event as MessageEvent<string>).data) as { jobs: Job[]; removed: string[] };
      merge(change.jobs, change.removed);
    });
    source.onerror = () => { // EventSource reconnects by itself
      const wasStreaming = streaming;
      streaming = false;
      if (wasStreaming) void poll();
    };
    timer = setTimeout(() => {
      if (streamed) return;
      source.close(); // held back, and it would only keep a connection busy
      wake.current = () => void poll();
      void refreshHealth();
      void poll();
    }, 2500);
    return () => { stopped = true; wake.current = () => undefined; clearTimeout(timer); source.close(); };
  }, [merge]);

  const actions = useMemo<Actions>(() => {
    /** Send once the server has answered everything before it. */
    const send = <T,>(id: string, request: (id: string) => Promise<T>): Promise<T> => {
      const turn = (line.current.get(id) ?? Promise.resolve()).then(() => request(id));
      const settled = turn.catch(() => undefined).then(() => { if (line.current.get(id) === settled) line.current.delete(id); });
      line.current.set(id, settled);
      return turn;
    };
    /** Hide rows now. The server's answer only matters if it refuses. */
    const takeAway = async (ids: string[], request: () => Promise<unknown>) => {
      const gone = latest.current.filter((job) => ids.includes(job.id));
      ids.forEach((id) => hidden.current.add(id));
      setJobs((current) => current.filter((job) => !ids.includes(job.id)));
      try {
        await request();
      } catch (error) {
        ids.forEach((id) => hidden.current.delete(id));
        merge(gone);
        throw error;
      }
    };
    const assume = async (id: string, change: Partial<Job> & { status: Job["status"] }, request: (id: string) => Promise<Job>) => {
      const before = latest.current.find((job) => job.id === id);
      assumed.current.set(id, change.status);
      setJobs((current) => current.map((job) => (job.id === id ? { ...job, ...change } : job)));
      try {
        const answer = await send(id, request);
        if (change.status === "queued" && assumed.current.get(id) === "queued") assumed.current.delete(id);
        merge([answer]);
      } catch (error) {
        assumed.current.delete(id);
        if (before) merge([before]);
        throw error;
      }
      wake.current();
    };
    return {
      add: async (items, options) => {
        const now = Date.now() / 1000;
        const drafts = items.map((item, i): Job => ({
          id: `new-${crypto.getRandomValues(new Uint32Array(2)).join("")}`, url: item.url ?? null, title: item.title ?? item.url ?? "File", uploader: null, site: null, duration: null, options,
          status: "queued", error_code: null, error_message: null, warnings: [], has_thumb: false, files_available: false, created_at: now + i / 1000, finished_at: null, expires_at: null, files: [], progress: null,
        }));
        const ids = drafts.map((job) => job.id);
        setJobs((current) => [...current, ...drafts]);
        setDrops((n) => n + 1);
        creating.current += 1;
        try {
          const { jobs: created } = await api.createJobs(items, options);
          created.forEach((job) => { mine.current.add(job.id); recent.current.add(job.id); });
          const real = created.map((job, i): Job => ({ ...job, key: ids[i] }));
          setJobs((current) => [...current.filter((job) => !ids.includes(job.id)), ...real].sort((a, b) => a.created_at - b.created_at));
          wake.current();
        } catch (error) {
          setJobs((current) => current.filter((job) => !ids.includes(job.id)));
          throw error;
        } finally {
          creating.current -= 1;
          if (!creating.current) { // The stream may have delivered newer versions first. A small file can even be ready by now.
            const waiting = [...early.current.values()];
            early.current.clear();
            merge(waiting);
          }
        }
      },
      retry: async (id) => {
        mine.current.add(id);
        hidden.current.delete(id);
        setDrops((n) => n + 1);
        try {
          await assume(id, { status: "queued", progress: null, error_message: null, finished_at: null }, api.retry);
        } catch (error) {
          mine.current.delete(id);
          throw error;
        }
      },
      cancel: (id) => assume(id, { status: "cancelled", progress: null }, api.cancel),
      remove: (id) => takeAway([id], () => send(id, api.remove)),
      clearFinished: () => takeAway(latest.current.filter((job) => !isActive(job)).map((job) => job.id), api.dismissFinished),
    };
  }, [merge]);

  const active = jobs.filter(isActive).length;
  const queue = useMemo(() => ({ jobs, loaded }), [jobs, loaded]);
  const status = useMemo(() => ({ online, health, autoSave, setAutoSave, drops, active }), [online, health, autoSave, setAutoSave, drops, active]);
  return (
    <ActionsContext.Provider value={actions}>
      <StatusContext.Provider value={status}>
        <QueueContext.Provider value={queue}>{children}</QueueContext.Provider>
      </StatusContext.Provider>
    </ActionsContext.Provider>
  );
}
