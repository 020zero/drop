"use client";

import { Search } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { JobRow } from "@/components/job-row";
import { server } from "@/lib/engine";
import { isAbort, messageOf } from "@/lib/engine/types";
import { useQueue } from "@/lib/queue";
import type { Job } from "@/lib/types";

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export default function History() {
  const { jobs: live } = useQueue();
  const [query, setQuery] = useState("");
  const [list, setList] = useState<{ jobs: Job[]; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [reload, setReload] = useState(0);
  // Deleted here. An answer that the server gave a moment before the deletion must not bring them back.
  const gone = useRef(new Set<string>());
  const current = useCallback((result: { jobs: Job[]; total: number }) => {
    const jobs = result.jobs.filter((job) => !gone.current.has(job.id));
    return { jobs, total: result.total - (result.jobs.length - jobs.length) };
  }, []);
  // Refetch when something finishes while this page is open.
  const finished = live.filter((job) => job.finished_at).map((job) => job.id).join();

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      server.history(query, 0, controller.signal).then(
        (result) => { setList(current(result)); setError(null); },
        (e) => { if (!isAbort(e)) setError(messageOf(e)); },
      );
    }, query ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, finished, reload, current]);

  const kept = useCallback((e: unknown, id?: string) => { if (id) gone.current.delete(id); setError(messageOf(e)); setReload((n) => n + 1); }, []);
  const more = () => list && server.history(query, list.jobs.length).then(current).then(
    (result) => setList({ total: result.total, jobs: [...list.jobs, ...result.jobs.filter((j) => !list.jobs.some((k) => k.id === j.id))] }),
    (e) => setError(messageOf(e)),
  );
  const removed = useCallback((id: string) => { gone.current.add(id); setList((l) => l && { total: l.total - 1, jobs: l.jobs.filter((j) => j.id !== id) }); }, []);
  const clear = () => {
    setList({ jobs: [], total: 0 });
    setConfirming(false);
    server.clearHistory().then(() => setReload((n) => n + 1), kept);
  };

  return (
    <div className="mx-auto max-w-[824px] px-4 pt-16 sm:px-8">
      <h1 className="font-display text-5xl font-medium tracking-[-0.05em]">History</h1>
      <div className="flex flex-wrap items-center gap-3 border-b border-line pt-8 pb-4">
        <div className="relative min-w-48 flex-1">
          <Search size={16} strokeWidth={1.75} aria-hidden className="pointer-events-none absolute top-3 left-3 text-muted" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search titles, sites and links" aria-label="Search history"
            className="control w-full pr-3 pl-9 placeholder:text-muted" />
        </div>
        {confirming ? (
          <div role="group" aria-label="Confirm clearing history" className="flex items-center gap-2">
            <button type="button" autoFocus onClick={clear} className="control px-3 text-error">Delete all history and files</button>
            <button type="button" onClick={() => setConfirming(false)} className="h-10 rounded-lg px-3 text-sm text-muted hover:text-ink">Keep</button>
          </div>
        ) : list && list.total > 0 && !query && <button type="button" onClick={() => setConfirming(true)} className="h-10 rounded-lg px-3 text-sm text-muted hover:text-ink">Clear history</button>}
      </div>
      {error && <p role="alert" className="pt-4 text-sm text-error">{error}</p>}
      {list && !list.jobs.length && <p className="py-16 text-center text-muted">{query ? "Nothing matches that search." : "Finished downloads will be listed here."}</p>}
      <ul>
        {list?.jobs.map((job) => <JobRow key={job.id} job={live.find((l) => l.id === job.id) ?? job} when={DATE.format(job.created_at * 1000)} onRemoved={removed} onKept={kept} />)}
      </ul>
      {list && list.jobs.length < list.total && (
        <button type="button" onClick={() => void more()} className="control mx-auto mt-4 block px-4">Show more ({list.total - list.jobs.length})</button>
      )}
    </div>
  );
}
