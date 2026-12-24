"use client";

import { APP } from "@/lib/app";
import { REPOSITORY, WEB } from "@/lib/hosted";
import { BASE } from "@/lib/tools";
import { useStatus } from "@/lib/queue";

const LINK = "py-3 text-ink underline decoration-line-strong underline-offset-4 hover:decoration-accent"; // the padding only makes them easier to touch

export function Footer() {
  const { health } = useStatus();
  const given = health?.abuse_contact;
  const contact = given && (given.startsWith("https://") ? given : given.includes("@") ? `mailto:${given}` : null);
  return (
    <footer className="mt-24 border-t border-line">
      <div className="mx-auto flex max-w-[1120px] flex-col gap-2 px-4 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <p className="text-[13px] text-muted">
          {WEB ? <>Free and open source, without ads or tracking. <a className={LINK} href={REPOSITORY}>Source code</a>{"\u2003"}<a className={LINK} href={`${BASE}/licenses.txt`}>Licenses</a>{"\u2003"}<a className={LINK} href={`${BASE}/privacy/`}>Privacy</a></> : <>Only download media you own or have permission to use.{APP && <>{" "}<a className={LINK} href="/licenses.html">Licenses</a></>}</>}
          {contact && <> <a className={LINK} href={contact}>Report a problem</a></>}
        </p>
        <p className="meta min-h-5">
          {health && [`yt-dlp ${health.versions.yt_dlp}`, health.versions.ffmpeg ? `ffmpeg ${health.versions.ffmpeg}` : "ffmpeg missing"].join("\u2003")}
        </p>
      </div>
    </footer>
  );
}
