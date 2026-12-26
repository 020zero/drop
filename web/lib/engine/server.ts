import { HOSTED } from "../hosted";
import type { Job, Media } from "../types";
import { ApiError, type ServerEngine } from "./types";

const OFFLINE = new ApiError("offline", HOSTED ? "DROP is not responding. Check your connection, or try again in a minute." : "DROP is not responding. Check that the server is still running.");

function toError(body: unknown, status: number): ApiError {
  const error = (body as { error?: { code: string; message: string } } | null)?.error;
  if (!error && status >= 502 && status <= 504) return OFFLINE; // said by what stands in front of DROP
  if (!error && status === 413) return new ApiError("too_large", "This file is too large to send over this connection.");
  return error ? new ApiError(error.code, error.message) : new ApiError("http", `The server answered with an error (${status}).`);
}

/**
 * DROP's Python server. base is empty when it has the same address as this page, or the address of a hosted one.
 * apart says that the page does not come from it. Then the cookie that keeps visitors apart has to be there before anything else is asked.
 */
export function serverEngine(base = "", apart = false): ServerEngine {
  const credentials = base ? "include" : "same-origin";
  let greeting: Promise<unknown> | null = null;
  let renew: (() => void) | null = null; // live updates belong to one visitor, so a new one needs a new stream
  const greet = () => (greeting ??= send("/api/health").catch((error) => { greeting = null; throw error; }));

  /** Waits for the greeting, and greets again if the visitor has deleted the cookie since. */
  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    if (!apart) return send<T>(path, init);
    await greet();
    return send<T>(path, init).catch(async (error) => {
      if (!(error instanceof ApiError) || error.code !== "no_visitor") throw error;
      greeting = null;
      await greet();
      renew?.();
      return send<T>(path, init);
    });
  }

  async function send<T>(path: string, init?: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await fetch(base + path, { credentials, ...init });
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

  return {
    links: true,
    health: () => request("/api/health"),
    platforms: () => request("/api/platforms"),
    probe: (url, signal) => post("/api/probe", { url }, signal),
    jobs: () => request("/api/jobs"),
    createJobs: (items, options) => post("/api/jobs", { items, options }),
    cancel: (id) => post(`/api/jobs/${id}/cancel`),
    retry: (id) => post(`/api/jobs/${id}/retry`),
    remove: (id) => request(`/api/jobs/${id}`, { method: "DELETE" }),
    dismissFinished: () => post("/api/jobs/dismiss"),
    history: (q, offset, signal) => request(`/api/history?${new URLSearchParams({ q, offset: String(offset), limit: "30" })}`, { signal }),
    clearHistory: () => request("/api/history", { method: "DELETE" }),

    listen: ({ snapshot, change, lost }) => {
      let source: EventSource | null = null;
      let again: ReturnType<typeof setTimeout>;
      let closed = false;
      const open = () => {
        if (closed) return;
        source = new EventSource(`${base}/api/events`, { withCredentials: Boolean(base) });
        source.addEventListener("snapshot", (event) => snapshot((JSON.parse((event as MessageEvent<string>).data) as { jobs: Job[] }).jobs));
        source.addEventListener("change", (event) => {
          const { jobs, removed } = JSON.parse((event as MessageEvent<string>).data) as { jobs: Job[]; removed: string[] };
          change(jobs, removed);
        });
        source.onerror = () => {
          lost(); // EventSource reconnects by itself, unless the server refused
          if (apart && source?.readyState === EventSource.CLOSED) { greeting = null; later(); }
        };
      };
      const start = () => greet().then(open, () => { if (!closed) { lost(); later(); } });
      const later = () => { clearTimeout(again); if (!closed) again = setTimeout(start, 5000); };
      renew = () => { source?.close(); open(); };
      if (apart) void start(); else open();
      return () => { closed = true; renew = null; clearTimeout(again); source?.close(); };
    },

    /** XMLHttpRequest, because fetch cannot report upload progress. */
    upload: (file, onProgress, signal) =>
      new Promise<Media>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `${base}/api/uploads?${new URLSearchParams({ name: file.name })}`);
        xhr.withCredentials = Boolean(base);
        xhr.responseType = "json";
        xhr.upload.onprogress = (e) => e.lengthComputable && onProgress((e.loaded / e.total) * 100);
        xhr.onload = () => (xhr.status < 300 ? resolve(xhr.response as Media) : reject(toError(xhr.response, xhr.status)));
        xhr.onerror = () => reject(OFFLINE);
        xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
        signal.addEventListener("abort", () => xhr.abort());
        xhr.send(file);
      }),

    fileUrl: (jobId, position) => `${base}/api/jobs/${jobId}/files/${position}`,
    archiveUrl: (jobId) => `${base}/api/jobs/${jobId}/archive`,
    archiveName: () => "",
    jobThumb: (jobId) => `${base}/api/jobs/${jobId}/thumbnail`,
    probeThumb: (probeId, item) => `${base}/api/probes/${probeId}/thumbnail${item ? `?item=${item}` : ""}`,
  };
}
