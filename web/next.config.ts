import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

/** Production is a static export that FastAPI serves, so there is one origin and one process. */
export default function config(phase: string): NextConfig {
  if (phase === PHASE_DEVELOPMENT_SERVER) {
    return {
      compress: false, // compression would buffer the progress stream
      rewrites: async () => [{ source: "/api/:path*", destination: "http://127.0.0.1:8000/api/:path*" }],
    };
  }
  return { output: "export", ...(process.env.DROP_OUT_DIR ? { distDir: process.env.DROP_OUT_DIR } : {}), turbopack: { root: __dirname }, images: { unoptimized: true } };
}
