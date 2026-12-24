"use client";

import { useEffect } from "react";
import { USED } from "@/lib/hosted";
import { BASE } from "@/lib/tools";

/** Chrome, Edge and new Safari can. The copy for other browsers has to include DROP's encoder. */
async function writesAac() {
  try { return Boolean((await AudioEncoder.isConfigSupported({ codec: "mp4a.40.2", numberOfChannels: 2, sampleRate: 48_000, bitrate: 128_000 })).supported); } catch { return false; }
}

/** Keeps a copy of the website in the browser, so it also opens without internet. The page itself comes first, and whoever saves data only gets a copy once they use DROP. */
export function Offline() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    const keep = () => void writesAac().then((own) => navigator.serviceWorker.register(`${BASE}/sw.js${own ? "" : "?aac"}`)).catch(() => undefined);
    const { saveData } = (navigator as { connection?: { saveData?: boolean } }).connection ?? {};
    if (saveData && !navigator.serviceWorker.controller) {
      window.addEventListener(USED, keep, { once: true });
      return () => window.removeEventListener(USED, keep);
    }
    let timer = 0;
    const later = () => { timer = window.setTimeout(keep, 1500); };
    if (document.readyState === "complete") later(); else window.addEventListener("load", later, { once: true });
    return () => { clearTimeout(timer); window.removeEventListener("load", later); };
  }, []);
  return null;
}
