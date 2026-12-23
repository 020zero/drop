import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

/** Set by site/build.mjs, which makes the website for GitHub Pages. */
const web = process.env.NEXT_PUBLIC_DROP_WEB === "1";

/** Production is a static export. FastAPI serves it, so there is one origin and one process. The website needs no server at all. */
export default function config(phase: string): NextConfig {
  // Pages that exist in only one of the two end in .local.tsx or .web.tsx.
  const shared: NextConfig = { pageExtensions: [web ? "web.tsx" : "local.tsx", "tsx", "ts"], turbopack: { root: __dirname, ...(web ? { resolveAlias: { "@/lib/engine": "./lib/engine/index.web.ts" } } : {}) } };
  if (phase === PHASE_DEVELOPMENT_SERVER) {
    return {
      ...shared,
      compress: false, // compression would buffer the progress stream
      rewrites: async () => [{ source: "/api/:path*", destination: "http://127.0.0.1:8000/api/:path*" }],
    };
  }
  const base = process.env.NEXT_PUBLIC_DROP_BASE;
  return {
    ...shared, output: "export", ...(process.env.DROP_OUT_DIR ? { distDir: process.env.DROP_OUT_DIR } : {}), images: { unoptimized: true },
    ...(web ? { basePath: base, trailingSlash: true } : {}),
  };
}
