/** Set while building the interface for the Android app, where DROP runs on the phone itself. */
export const APP = process.env.NEXT_PUBLIC_DROP_APP === "1";

/** What the app offers to its own page. */
interface Native {
  /** The text in the clipboard, which a page inside an app cannot read by itself. */
  paste: () => string;
  /** What another app shared with DROP, once. */
  shared: () => string;
  /** Downloads that were just started. The app keeps them going, and saves them when they are done, also while its page sleeps. */
  started: (ids: string, save: boolean) => void;
}
export const native = (): Native | null => (APP && typeof window !== "undefined" ? (window as unknown as { dropApp?: Native }).dropApp ?? null : null);
/** Told to the window when another app shared something while DROP was open. */
export const SHARED = "drop-shared";
