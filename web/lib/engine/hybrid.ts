import type { Job } from "../types";
import { ApiError, type Engine } from "./types";

/**
 * Files stay in the page. A link is read there too where its site allows it, and by the server everywhere else.
 * Both share one queue.
 */
export function hybrid(files: Engine, links: Engine): Engine {
  // Ids made in the page start with "local-", so every call finds its way back to where the job lives.
  const of = (id: string) => (id.startsWith("local-") ? files : links);
  return {
    links: true,
    probe: async (url, signal) => {
      if (files.needsApp?.(url)) return links.probe(url, signal);
      return files.probe(url, signal).catch((error) => { if (error instanceof ApiError && error.code === "app") return links.probe(url, signal); throw error; });
    },
    upload: files.upload,
    health: links.health,
    jobs: async () => ({ jobs: (await Promise.all([files.jobs(), links.jobs()])).flatMap((answer) => answer.jobs) }),
    createJobs: (items, options) => (items.every((item) => item.upload_id || item.probe_id?.startsWith("local-")) ? files : links).createJobs(items, options),
    cancel: (id) => of(id).cancel(id),
    retry: (id) => of(id).retry(id),
    remove: (id) => of(id).remove(id),
    dismissFinished: () => Promise.all([files.dismissFinished(), links.dismissFinished()]),
    listen: ({ snapshot, change, lost }) => {
      // A snapshot replaces the whole queue, so each side's has to carry what the other one has.
      let local: Job[] = [];
      let remote: Job[] | null = null; // An unreachable server counts as empty, so files keep working.
      const all = () => remote && snapshot([...local, ...remote]);
      const stop = [
        files.listen({ snapshot: (jobs) => { local = jobs; all(); }, change: (jobs, removed) => { void files.jobs().then((now) => { local = now.jobs; }); change(jobs, removed); }, lost: () => undefined }),
        links.listen({ snapshot: (jobs) => { remote = jobs; all(); }, change, lost: () => { if (!remote) { remote = []; all(); } lost(); } }),
      ];
      return () => stop.forEach((end) => end());
    },
    fileUrl: (jobId, position) => of(jobId).fileUrl(jobId, position),
    archiveUrl: (jobId) => of(jobId).archiveUrl(jobId),
    archiveName: (jobId) => of(jobId).archiveName(jobId),
    jobThumb: (jobId) => of(jobId).jobThumb(jobId),
    probeThumb: (probeId, item) => of(probeId).probeThumb(probeId, item),
  };
}
