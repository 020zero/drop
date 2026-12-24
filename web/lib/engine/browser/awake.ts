/**
 * Keeps the screen on while there is work. A phone that turns it off also stops the page, and with it the conversion.
 * Returns what to call whenever work may have begun or ended.
 */
export function keepAwake(busy: () => boolean): () => void {
  let lock: WakeLockSentinel | null = null;
  let asking = false;
  const check = async () => {
    if (!busy()) { void lock?.release(); lock = null; return; }
    if (lock || asking || document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
    asking = true;
    try {
      const mine = lock = await navigator.wakeLock.request("screen");
      mine.addEventListener("release", () => { if (lock === mine) lock = null; }); // the browser does that whenever the page is out of sight
    } catch { /* not allowed, for example with a low battery */ } finally { asking = false; }
    if (!busy()) void check();
  };
  document.addEventListener("visibilitychange", () => void check());
  return () => void check();
}
