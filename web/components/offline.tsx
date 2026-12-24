"use client";

import { useEffect } from "react";
import { BASE } from "@/lib/tools";

/** Chrome, Edge and new Safari write AAC themselves. Other browsers need an encoder for it, which has to be part of their copy. */
async function keepEncoder() {
  const own = "AudioEncoder" in window && await AudioEncoder.isConfigSupported({ codec: "mp4a.40.2", numberOfChannels: 2, sampleRate: 48_000, bitrate: 128_000 }).then(({ supported }) => supported, () => false);
  if (own) return;
  if (!navigator.serviceWorker.controller) await new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
  await fetch(process.env.NEXT_PUBLIC_DROP_AAC!); // stored by sw.js on its way through
}

/** Keeps a copy of the website in the browser, so it also opens without internet. The page itself comes first, and whoever saves data only gets a copy once they use DROP. */
export function Offline() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    const keep = () => void navigator.serviceWorker.register(`${BASE}/sw.js`).then(() => navigator.serviceWorker.ready).then(keepEncoder).catch(() => undefined);
    const { saveData } = (navigator as { connection?: { saveData?: boolean } }).connection ?? {};
    if (saveData && !navigator.serviceWorker.controller) {
      for (const event of ["change", "drop"]) window.addEventListener(event, keep, { once: true });
      return () => { for (const event of ["change", "drop"]) window.removeEventListener(event, keep); };
    }
    let timer = 0;
    const later = () => { timer = window.setTimeout(keep, 1500); };
    if (document.readyState === "complete") later(); else window.addEventListener("load", later, { once: true });
    return () => { clearTimeout(timer); window.removeEventListener("load", later); };
  }, []);
  return null;
}
