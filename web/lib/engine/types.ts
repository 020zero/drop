import type { Codec, Health, Job, JobItem, JobOptions, Media, Platforms } from "../types";

export class ApiError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");
export const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError";

export interface Listener {
  /** The whole queue. */
  snapshot: (jobs: Job[]) => void;
  change: (jobs: Job[], removed: string[]) => void;
  /** The live connection broke. It repairs itself, and a snapshot follows. */
  lost: () => void;
}

/**
 * Something that can read media and make files from it. The interface only knows this contract, so it does not
 * matter to it whether the work happens in DROP on this computer, in the page itself, or on a hosted server.
 */
export interface Engine {
  /** Whether it can read links. Without that, the page says so and offers DROP for the computer. */
  links: boolean;
  /** The name of a site whose links only DROP on a computer can read, or null. Absent when a server reads them. */
  needsApp?: (url: string) => string | null;
  /** Gets ready to read links, and tells which video codecs it can make. Absent when a server does the work. */
  ready?: () => Promise<Codec[]>;
  /** Reads a link. */
  probe: (url: string, signal: AbortSignal) => Promise<Media>;
  /** Reads a file from this computer. */
  upload: (file: File, onProgress: (percent: number) => void, signal: AbortSignal) => Promise<Media>;

  jobs: () => Promise<{ jobs: Job[] }>;
  createJobs: (items: JobItem[], options: JobOptions) => Promise<{ jobs: Job[] }>;
  cancel: (id: string) => Promise<Job>;
  retry: (id: string) => Promise<Job>;
  remove: (id: string) => Promise<void>;
  dismissFinished: () => Promise<unknown>;
  listen: (listener: Listener) => () => void;

  /** Versions and limits. null when the page does the work itself. */
  health: () => Promise<Health | null>;

  fileUrl: (jobId: string, position: number) => string;
  archiveUrl: (jobId: string) => string;
  /** What its ZIP is called. Empty when the server names it. */
  archiveName: (jobId: string) => string;
  jobThumb: (jobId: string) => string;
  probeThumb: (probeId: string, item?: number) => string;
}

/** What only a DROP server has: a history that outlives the page, and a list of sites. */
export interface ServerEngine extends Engine {
  platforms: () => Promise<Platforms>;
  history: (q: string, offset: number, signal?: AbortSignal) => Promise<{ jobs: Job[]; total: number }>;
  clearHistory: () => Promise<{ deleted: number }>;
}
