/** Set while building the copy that strangers use, so it never claims to run on the reader's computer. */
export const HOSTED = process.env.NEXT_PUBLIC_DROP_HOSTED === "1";
/** Set while building the website, where files are converted in the page itself. */
export const WEB = process.env.NEXT_PUBLIC_DROP_WEB === "1";
/** Set while building the website with a DROP server behind the same address, which reads the links that a web page may not. */
export const SERVER = Boolean(process.env.NEXT_PUBLIC_DROP_API);
export const REPOSITORY = "https://github.com/020zero/drop";
export const RELEASE = `${REPOSITORY}/releases/latest`;
/** Told to the window when the page starts to read a file or a link, however it got there. */
export const USED = "drop-used";
