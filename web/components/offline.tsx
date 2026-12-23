"use client";

import { useEffect } from "react";
import { BASE } from "@/lib/tools";

/** Keeps a copy of the website in the browser once it has loaded, so it also opens without internet. */
export function Offline() {
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) void navigator.serviceWorker.register(`${BASE}/sw.js`).catch(() => undefined);
  }, []);
  return null;
}
