"use client";

import { ArrowRight, ExternalLink } from "lucide-react";
import { useState } from "react";
import { prettyUrl } from "@/lib/format";
import { RELEASE } from "@/lib/hosted";

/** Where DROP answers on the reader's own computer. It accepts nothing from other pages, so a link travels in the address, as a click would. */
const LOCAL = "http://localhost:8000/";
const KEY = "#link=";

/** The links that another page put in the address, or null. The address is cleaned, so a reload does not bring them back. */
export function readHandoff(): string | null {
  if (!location.hash.startsWith(KEY)) return null;
  let text = "";
  try { text = decodeURIComponent(location.hash.slice(KEY.length)); } catch { /* damaged */ }
  history.replaceState(null, "", location.pathname + location.search);
  return text.length <= 8000 && text.split("\n").every((line) => /^https?:\/\/\S+$/.test(line)) ? text : null;
}

/** onRead: this page can read the links, but has not been told to yet. Without it, only DROP on a computer can. */
export function LinkHandoff({ links, site, reason, onRead }: { links: string[]; /** Its name, if it is a known one. */ site: string | null; reason: string | null; onRead?: () => void }) {
  const [opened, setOpened] = useState(false);
  const { host, path } = prettyUrl(links[0]);
  const text = links.map((link) => (link.includes("://") ? link : `https://${link}`)).join("\n");
  const more = links.length > 1 ? ` and ${links.length - 1} more` : "";
  if (onRead) return (
    <div className="flex animate-enter flex-wrap items-center gap-3 rounded-[10px] border border-line bg-field p-4 text-sm">
      <p className="min-w-52 flex-1 break-all text-muted">Another page sent you here with <span className="text-ink">{host}{path}</span>{more}.</p>
      <button type="button" onClick={onRead} className="control px-4 max-sm:w-full">Read this link</button>
    </div>
  );
  return (
    <div className="animate-enter rounded-[10px] border border-line bg-field p-4">
      <p className="font-medium">{site ? `${site} links need the DROP app` : "This link needs the DROP app"}</p>
      <p className="pt-1 text-sm text-muted">{reason ?? "This site does not let web pages fetch its media."} {site === "TikTok" ? "The free app for your computer can save its public videos, unless your network blocks TikTok." : site ? "The free app for your computer can." : "The free app for your computer knows more sites."}</p>
      <div className="flex flex-wrap gap-2 pt-4">
        <a href={RELEASE} className="flex h-11 items-center gap-2 rounded-[10px] bg-accent px-4 text-sm font-semibold text-night hover:bg-accent-hover max-sm:w-full max-sm:justify-center sm:h-10">
          Get DROP for Windows<ArrowRight size={16} strokeWidth={2.25} aria-hidden />
        </a>
        <a href={`${LOCAL}${KEY}${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer"
          onClick={() => { setOpened(true); navigator.clipboard?.writeText(text).catch(() => undefined); }}
          className="control flex items-center gap-2 px-4 pointer-coarse:hidden">
          Open in my DROP<ExternalLink size={15} strokeWidth={1.75} aria-hidden />
        </a>
      </div>
      {opened && <p role="status" className="pt-3 text-[13px] text-muted">DROP has to be running for this. The link is copied too, so if the field there is empty, press Ctrl+V. If the page does not open, start DROP first.</p>}
    </div>
  );
}
