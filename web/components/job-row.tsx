"use client";

import { Download, FileText, Image as ImageIcon, RotateCw, Trash2, X } from "lucide-react";
import { memo, useState } from "react";
import { engine } from "@/lib/engine";
import { messageOf } from "@/lib/engine/types";
import { bytes, clock, describeOptions } from "@/lib/format";
import { useQueueActions } from "@/lib/queue";
import type { Job } from "@/lib/types";
import { Thumb } from "./thumb";

const ICON = { size: 16, strokeWidth: 1.75, "aria-hidden": true } as const;
const PHASES = { starting: "Reading link", loading: "Getting the converter", downloading: "Downloading", subtitles: "Getting subtitles", converting: "Converting", finishing: "Finishing" };

function Status({ job }: { job: Job }) {
  if (job.status === "queued") return <>Waiting</>;
  if (job.status === "cancelled") return <>Cancelled</>;
  if (job.status === "failed") return <span className="font-sans text-[13px] text-error">{job.error_message}</span>;
  if (job.status === "running") {
    const p = job.progress;
    const parts = [
      p?.received ? `${bytes(p.received)}${p.total ? ` of ${bytes(p.total)}` : ""}` : "",
      p?.speed ? `${bytes(p.speed)}/s` : "",
      p?.eta != null && p.eta > 0 ? `${clock(p.eta)} left` : "",
    ].filter(Boolean);
    return <><span className="text-ink">{PHASES[p?.phase ?? "starting"]}{p?.count ? ` ${p.item} of ${p.count}` : ""}{p?.percent != null ? ` ${Math.floor(p.percent)}%` : ""}</span>{parts.length > 0 && `\u2003${parts.join("\u2003")}`}</>;
  }
  const size = job.files.reduce((sum, file) => sum + file.size, 0);
  const extension = job.files.length === 1 ? job.files[0].name.split(".").pop()!.toUpperCase() : `${job.files.length} files`;
  return <>{[describeOptions(job) || extension, bytes(size), job.files_available ? "" : "File cleaned up"].filter(Boolean).join("\u2003")}</>;
}

function Bar({ job }: { job: Job }) {
  const percent = job.progress?.percent ?? null;
  return (
    <div role="progressbar" aria-label={`${job.title} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent === null ? undefined : Math.floor(percent)}
      className="mt-2 h-0.5 overflow-hidden rounded bg-line">
      {percent === null
        ? <div className="h-full w-1/4 animate-seek bg-accent" />
        : <div className="h-full origin-left bg-accent transition-transform duration-200 ease-linear" style={{ transform: `scaleX(${percent / 100})` }} />}
    </div>
  );
}

/** Memoised: progress of one download redraws only its own row. */
export const JobRow = memo(function JobRow({ job, onRemoved, onKept, when }: {
  job: Job; onRemoved?: (id: string) => void; /** The server refused to delete it. */ onKept?: (error: unknown, id: string) => void; when?: string;
}) {
  const { retry, cancel, remove } = useQueueActions();
  const sending = job.id.startsWith("new-");
  const [error, setError] = useState<string | null>(null);
  const active = job.status === "running" || job.status === "queued";
  const attempt = (action: () => Promise<unknown>) => { setError(null); action().catch((e) => setError(messageOf(e))); };
  const ready = job.status === "done" && job.files_available;
  const bundle = job.files.filter((file) => file.kind === "media").length > 1;
  const main = job.files[0];
  const others = bundle ? job.files : job.files.slice(1);

  return (
    <li className="flex animate-enter gap-4 border-line py-4 not-first:border-t">
      <Thumb src={job.has_thumb ? engine.jobThumb(job.id) : null} kind={job.options.mode} className="h-12 w-[72px]" />
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] leading-6 font-medium" title={job.title}>{job.title}</p>
            <div className="meta break-words whitespace-pre-wrap" aria-live={job.status === "running" ? "off" : "polite"}><Status job={job} /></div>
            {when && <p className="meta truncate">{[when, job.site].filter(Boolean).join("\u2003")}</p>}
          </div>
          <div className="-mr-2 flex shrink-0 sm:mr-0">
            {active && !sending && <button type="button" onClick={() => attempt(() => cancel(job.id))} className="icon-button" aria-label={`Cancel ${job.title}`}><X {...ICON} /></button>}
            {ready && (
              <a href={bundle ? engine.archiveUrl(job.id) : engine.fileUrl(job.id, main.position)} download={bundle ? engine.archiveName(job.id) : main.name}
                aria-label={bundle ? `Save all ${job.files.length} files of ${job.title} as a ZIP` : `Save ${main.name}`} className="control flex items-center gap-2 px-3 text-sm">
                <Download {...ICON} /><span className="max-sm:hidden">{bundle ? "Save all" : "Save"}</span>
              </a>
            )}
            {!active && !ready && (
              <button type="button" onClick={() => attempt(() => retry(job.id))} className="control flex items-center gap-2 px-3" aria-label={`Retry ${job.title}`}>
                <RotateCw {...ICON} /><span className="max-sm:hidden">Retry</span>
              </button>
            )}
            {!active && (
              <button type="button" onClick={() => { onRemoved?.(job.id); attempt(() => remove(job.id).catch((e) => { onKept?.(e, job.id); throw e; })); }} className="icon-button ml-1" aria-label={`Delete ${job.title}`}>
                <Trash2 {...ICON} />
              </button>
            )}
          </div>
        </div>
        {job.status === "running" && <Bar job={job} />}
        {ready && others.length > 0 && (
          <ul className="flex flex-wrap gap-x-4 pt-1">
            {others.map((file) => (
              <li key={file.position} className="max-w-full">
                <a href={engine.fileUrl(job.id, file.position)} download={file.name} className="meta flex h-11 items-center sm:h-8 gap-2 rounded hover:text-ink" title={file.name}>
                  {file.kind === "media" ? <Download {...ICON} size={14} /> : file.kind === "thumbnail" ? <ImageIcon {...ICON} size={14} /> : <FileText {...ICON} size={14} />}
                  {file.kind === "media" ? file.name.replace(/^.* - (?=\d+\b)/, "").replace(/ \[\d+p\]/, "") : file.kind === "thumbnail" ? "Thumbnail" : file.name.split(".").slice(-2).join(".")}
                </a>
              </li>
            ))}
          </ul>
        )}
        {job.warnings.map((warning) => <p key={warning} className="pt-1 text-[13px] text-muted">{warning}</p>)}
        {error && <p role="alert" className="pt-1 text-[13px] text-error">{error}</p>}
      </div>
    </li>
  );
});
