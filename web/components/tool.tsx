"use client";

import Link from "next/link";
import { useRef } from "react";
import type { Draft } from "@/lib/outputs";
import { TOOLS } from "@/lib/tools";
import { Composer } from "./composer";
import { QueueList } from "./queue-list";

/** The form and its queue. Finished files are brought into view. */
export function Converter(props: { preset?: Partial<Draft>; accept?: string; watch?: boolean }) {
  const queue = useRef<HTMLDivElement>(null);
  const reveal = () => setTimeout(() => queue.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 80);
  return <><Composer {...props} onQueued={reveal} /><div ref={queue}><QueueList /></div></>;
}

export function ToolLinks({ current }: { current?: string }) {
  return (
    <nav aria-label="Tools" className="mx-auto max-w-[640px] pt-20">
      <ul className="flex flex-wrap items-center justify-center gap-x-6 sm:gap-x-8">
        {TOOLS.filter((tool) => tool.slug !== current).map((tool) => (
          <li key={tool.slug}><Link prefetch={false} href={`/${tool.slug}`} className="flex h-11 items-center rounded text-sm text-muted hover:text-ink sm:h-9">{tool.name}</Link></li>
        ))}
      </ul>
    </nav>
  );
}

export function Notes({ title, notes }: { title: string; notes: { question: string; answer: React.ReactNode }[] }) {
  return (
    <section aria-label={title} className="mx-auto max-w-[760px] pt-24">
      <dl className="border-t border-line">
        {notes.map((note) => (
          <div key={note.question} className="grid gap-x-10 gap-y-1 border-b border-line py-5 sm:grid-cols-[240px_1fr]">
            <dt className="font-medium">{note.question}</dt>
            <dd className="text-[15px] text-muted">{note.answer}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
