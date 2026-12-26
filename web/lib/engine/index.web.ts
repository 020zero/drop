import { browserEngine } from "./browser/engine";
import { hybrid } from "./hybrid";
import { serverEngine } from "./server";
import type { Engine } from "./types";

/*
 * The website. Files are handled in the page, and so are links to sites that let web pages read them. The others need a
 * server, and the published website has none: build with NEXT_PUBLIC_DROP_API=same to connect one behind the same address, and they work by themselves.
 */
const hosted = process.env.NEXT_PUBLIC_DROP_API;
const files = browserEngine();
export const engine: Engine = hosted ? hybrid(files, serverEngine(hosted === "same" ? "" : hosted.replace(/\/$/, ""), true)) : files;
