"use client";

import { useEffect, useState } from "react";
import { server } from "@/lib/engine";
import { messageOf } from "@/lib/engine/types";
import type { Platforms } from "@/lib/types";

function Group({ title, intro, rows }: { title: string; intro: string; rows: { name: string; text: string; media?: string[] }[] }) {
  return (
    <section className="grid gap-x-12 gap-y-6 border-t border-line py-10 md:grid-cols-[240px_1fr]">
      <div>
        <h2 className="font-display text-xl font-medium tracking-tight">{title}</h2>
        <p className="pt-2 text-sm text-muted">{intro}</p>
      </div>
      <dl>
        {rows.map((row) => (
          <div key={row.name} className="border-line py-4 first:pt-0 not-first:border-t">
            <dt className="flex flex-wrap items-baseline justify-between gap-x-6 font-medium">{row.name}{row.media && <span className="meta">{row.media.join("\u2002")}</span>}</dt>
            <dd className="pt-1 text-sm text-muted">{row.text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export default function Sites() {
  const [data, setData] = useState<Platforms | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { server.platforms().then(setData, (e) => setError(messageOf(e))); }, []);
  return (
    <div className="mx-auto max-w-[1120px] px-4 pt-16 sm:px-8">
      <h1 className="font-display text-5xl font-medium tracking-[-0.05em]">Sites</h1>
      <p className="max-w-xl pt-4 pb-12 text-muted">
        DROP reads media that is public without signing in. It does not bypass DRM, logins, regional limits or bot checks.
      </p>
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
      {data && (
        <>
          <Group title="Works" intro="Checked with real links. Sites change often, so any of them can break until yt-dlp is updated."
            rows={data.supported.map((s) => ({ name: s.name, text: s.note, media: s.media }))} />
          <Group title="May work" intro="Recognised, but not confirmed." rows={data.untested.map((s) => ({ name: s.name, text: s.reason }))} />
          <Group title="Does not work" intro="Left out on purpose, or not possible without an account." rows={data.unsupported.map((s) => ({ name: s.name, text: s.reason }))} />
        </>
      )}
    </div>
  );
}
