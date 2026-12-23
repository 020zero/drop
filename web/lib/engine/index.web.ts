import { browserEngine } from "./browser/engine";
import { hybrid } from "./hybrid";
import { serverEngine } from "./server";
import type { Engine } from "./types";

/*
 * The website. Files are handled in the page, and so are links to sites that let web pages read them. The others need a
 * server, and there is none yet: build with NEXT_PUBLIC_DROP_API=https://... to connect one, and they work by themselves.
 */
const hosted = process.env.NEXT_PUBLIC_DROP_API;
const files = browserEngine();
export const engine: Engine = hosted ? hybrid(files, serverEngine(hosted.replace(/\/$/, ""))) : files;
