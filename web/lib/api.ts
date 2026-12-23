import { HOSTED } from "./hosted";
import type { Health, Job, JobItem, JobOptions, Media, Platforms } from "./types";

export class ApiError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const OFFLINE = new ApiError("offline", HOSTED ? "DROP is not responding. Check your connection, or try again in a minute." : "DROP is not responding. Check that the server is still running.");

function toError(body: unknown, status: number): ApiError {
  const error = (body as { error?: { code: string; message: string } } | null)?.error;
  if (!error && status === 413) return new ApiError("too_large", "This file is too large to send over this connection.");
  return error ? new ApiError(error.code, error.message) : new ApiError("http", `The server answered with an error (${status}).`);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") throw cause;
    throw OFFLINE;
  }
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) throw toError(body, response.status);
  return body as T;
}

const post = <T>(path: string, body?: unknown, signal?: AbortSignal) =>
  request<T>(path, {
    method: "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });

export const api = {
  health: () => request<Health>("/api/health"),
  platforms: () => request<Platforms>("/api/platforms"),
  probe: (url: string, signal: AbortSignal) => post<Media>("/api/probe", { url }, signal),
  jobs: () => request<{ jobs: Job[] }>("/api/jobs"),
  createJobs: (items: JobItem[], options: JobOptions) => post<{ jobs: Job[] }>("/api/jobs", { items, options }),
  cancel: (id: string) => post<Job>(`/api/jobs/${id}/cancel`),
  retry: (id: string) => post<Job>(`/api/jobs/${id}/retry`),
  remove: (id: string) => request<void>(`/api/jobs/${id}`, { method: "DELETE" }),
  dismissFinished: () => post<{ dismissed: number }>("/api/jobs/dismiss"),
  history: (q: string, offset: number, signal?: AbortSignal) =>
    request<{ jobs: Job[]; total: number }>(`/api/history?${new URLSearchParams({ q, offset: String(offset), limit: "30" })}`, { signal }),
  clearHistory: () => request<{ deleted: number }>("/api/history", { method: "DELETE" }),

  /** XMLHttpRequest, because fetch cannot report upload progress. */
  upload: (file: File, onProgress: (percent: number) => void, signal: AbortSignal) =>
    new Promise<Media>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/uploads?${new URLSearchParams({ name: file.name })}`);
      xhr.responseType = "json";
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress((e.loaded / e.total) * 100);
      xhr.onload = () => (xhr.status < 300 ? resolve(xhr.response as Media) : reject(toError(xhr.response, xhr.status)));
      xhr.onerror = () => reject(OFFLINE);
      xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
      signal.addEventListener("abort", () => xhr.abort());
      xhr.send(file);
    }),
};

export const fileUrl = (jobId: string, position: number) => `/api/jobs/${jobId}/files/${position}`;
export const jobThumb = (jobId: string) => `/api/jobs/${jobId}/thumbnail`;
export const probeThumb = (probeId: string, item?: number) => `/api/probes/${probeId}/thumbnail${item ? `?item=${item}` : ""}`;
export const archiveUrl = (jobId: string) => `/api/jobs/${jobId}/archive`;

/** Saves through the browser. An empty name keeps the one the server gives. */
export function saveUrl(url: string, name = "") {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");
export const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError";
