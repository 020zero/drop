"use client";

import { useState } from "react";
import { messageOf } from "@/lib/engine/types";
import { WEB } from "@/lib/hosted";
import { useQueue, useQueueActions, useStatus } from "@/lib/queue";
import { Checkbox } from "./fields";
import { JobRow } from "./job-row";

export function QueueList() {
  const { jobs } = useQueue();
  const { autoSave, setAutoSave, health, active } = useStatus();
  const { clearFinished } = useQueueActions();
  const [error, setError] = useState<string | null>(null);
  if (!jobs.length) return null;
  const finished = jobs.length - active;
  const hosted = !WEB || jobs.some((job) => !job.id.startsWith("local-")); // some of these are on a server
  return (
    <section aria-labelledby="queue-title" className="mx-auto w-full max-w-[760px] animate-enter pt-16">
      <div className="flex flex-wrap items-center justify-between gap-x-6 border-b border-line pb-2">
        <h2 id="queue-title" className="font-display text-xl font-medium tracking-tight">
          Queue <span className="ml-2 font-mono text-xs tracking-normal text-muted">{active ? `${active} active` : `${finished} finished`}</span>
        </h2>
        <div className="flex items-center gap-4">
          <Checkbox checked={autoSave} onChange={setAutoSave}>Save when done</Checkbox>
          {finished > 0 && <button type="button" onClick={() => { setError(null); clearFinished().catch((e) => setError(messageOf(e))); }} className="h-11 rounded-lg text-sm sm:h-10 text-muted hover:text-ink">Clear finished</button>}
        </div>
      </div>
      {error && <p role="alert" className="pt-3 text-sm text-error">{error}</p>}
      <ul>{[...jobs].reverse().map((job) => <JobRow key={job.key ?? job.id} job={job} />)}</ul>
      {WEB && !hosted && <p className="border-t border-line pt-4 text-[13px] text-muted">Files stay in this tab until you close it.</p>}
      {health && hosted && <p className="border-t border-line pt-4 text-[13px] text-muted">Files stay here for {health.limits.retention_hours === 1 ? "an hour" : `${health.limits.retention_hours} hours`}, then DROP deletes its copy. Saved files are yours to keep.</p>}
    </section>
  );
}
