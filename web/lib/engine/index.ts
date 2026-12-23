import { serverEngine } from "./server";

/*
 * Which engine this build uses. This file is for DROP on a computer or a server, where FastAPI serves the page.
 * The website is built with index.web.ts in its place, see next.config.ts.
 */
export const server = serverEngine();
export const engine = server;
