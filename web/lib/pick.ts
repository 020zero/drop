import { isAbort } from "./engine/types";

/** What the file dialogs offer. Browsers do not count every one of these endings as a video or a sound. */
export const VIDEO = "video/*,.mkv,.avi,.flv,.wmv,.ts";
export const SOUND = "audio/*,.mp3,.m4a,.aac,.wav,.aif,.aiff,.caf,.flac,.ogg,.oga,.opus,.amr,.wma";
export const MEDIA = `${VIDEO},${SOUND},image/*`;

/**
 * iPhones and iPads take audio/* for videos, and they grey out files of a kind they do not know, MKV, WMA and CAF among
 * them, even when the page names the ending. So there everything can be chosen, except on the pages for pictures.
 */
export const greysOut = (accept: string) => accept.includes("video/") && (/iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

/*
 * Before a page's own field for several kinds of media opens, Chrome on Android asks whether it may use the camera, and
 * it then hides the names of videos and photos. Its newer picker does neither.
 */

type Open = (options: { multiple: boolean; types: { accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle[]>;
const picker = () => (window as { showOpenFilePicker?: Open }).showOpenFilePicker;

/** Browsers inside other apps ("wv") have the picker too, but not everything that belongs to it. */
export const hasPicker = () => /Android(?!.*; wv\))/.test(navigator.userAgent) && Boolean(picker());

/** The chosen files, none if the reader changed their mind, or null if the page's own field has to do it. */
export async function pickFiles(accept: string): Promise<File[] | null> {
  const kinds = accept.split(",");
  const endings = kinds.filter((kind) => kind.startsWith("."));
  const types = kinds.filter((kind) => kind.includes("/")).map((type, i): [string, string[]] => [type, i ? [] : endings]);
  try {
    const chosen = await picker()!({ multiple: true, types: [{ accept: Object.fromEntries(types) }] });
    return await Promise.all(chosen.map((file) => file.getFile()));
  } catch (error) {
    return isAbort(error) ? [] : null;
  }
}
