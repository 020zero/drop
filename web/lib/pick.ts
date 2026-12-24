import { isAbort } from "./engine/types";

/** What the file dialogs offer. Browsers do not count every one of these endings as a video. */
export const VIDEO = "video/*,.mkv,.avi,.flv,.wmv,.ts";
/** Safari on iPhones takes audio/* for videos and greys out every song, so the endings are named too. It does not know .caf by its ending. */
export const SOUND = "audio/*,.mp3,.m4a,.aac,.wav,.aif,.aiff,.caf,.flac,.ogg,.oga,.opus,.amr,.wma,audio/x-caf";
export const MEDIA = `${VIDEO},${SOUND},image/*`;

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
