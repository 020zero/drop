"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { HOSTED, SERVER, WEB } from "@/lib/hosted";
import { useStatus } from "@/lib/queue";

const LINKS = WEB ? [
  { href: "/", label: "Convert" },
  { href: "/media-downloader", label: "Download links" },
] : [
  { href: "/", label: "Download" },
  { href: "/history", label: "History" },
  { href: "/sites", label: "Sites" },
];

export function Wordmark() {
  const { drops } = useStatus();
  return (
    <span className="wordmark text-[26px] leading-none">
      drop<span key={drops} className={`inline-block text-accent ${drops ? "animate-drop" : ""}`}>.</span>
    </span>
  );
}

export function Nav() {
  const path = usePathname().replace(/(.)\/$/, "$1");
  const { online, active } = useStatus();
  return (
    <header className="border-b border-line">
      <nav aria-label="Main" className="mx-auto flex h-16 max-w-[1120px] items-center justify-between px-4 sm:px-8">
        <Link href="/" aria-label="drop. home" className="rounded-lg pt-1.5 pb-2.5"><Wordmark /></Link>
        <ul className="-mr-3 flex items-center">
          {LINKS.map(({ href, label }) => {
            const current = path === href;
            return (
              <li key={href}>
                <Link href={href} aria-current={current ? "page" : undefined}
                  className={`flex h-11 items-center gap-2 rounded-lg px-3 text-sm sm:h-10 ${current ? "text-ink" : "text-muted hover:text-ink"}`}>
                  {label}
                  {href === "/" && active > 0 && <span className="font-mono text-xs text-accent" aria-label={`${active} in progress`}>{active}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {!online && (
        <p role="alert" className="border-t border-line bg-surface px-4 py-3 text-center text-sm text-error">
          {SERVER ? "The server for links cannot be reached. Files from this device still work." : HOSTED ? "Lost contact with DROP. This page will reconnect." : "Lost contact with DROP. Start it again with start.bat and this page will reconnect."}
        </p>
      )}
    </header>
  );
}
