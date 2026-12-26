import { defineConfig, devices } from "@playwright/test";

/**
 * The website with a DROP server behind the same address. How to build it is in site/hybrid.mjs. Then: npm run test:hybrid
 * The links are real, so this needs the internet and never runs by itself. DROP_LIVE=1 adds the platforms.
 */
const PORT = 8150;
const url = process.env.DROP_SITE_URL ?? `http://localhost:${PORT}/`;

export default defineConfig({
  testDir: "e2e-hybrid",
  timeout: 90_000,
  workers: 2,
  reporter: [["list"]],
  globalSetup: "./e2e-site/fixtures.ts",
  use: { baseURL: url, acceptDownloads: true, ignoreHTTPSErrors: url.startsWith("https://localhost") }, // Caddy signs that one itself
  projects: [
    { name: "computer", use: { channel: "chrome", viewport: { width: 1280, height: 900 } } },
    { name: "android", use: { ...devices["Pixel 7"], channel: "chrome" } },
    { name: "iphone", use: { ...devices["iPhone 15"] } }, // Safari's engine with the size and touch of an iPhone, not an iPhone
  ],
  webServer: process.env.DROP_SITE_URL ? undefined : {
    command: `node site/hybrid.mjs ${PORT}`, url: `${url}api/health`, reuseExistingServer: false,
    env: { DROP_PROBES_PER_MINUTE: "100", DROP_JOBS_PER_MINUTE: "100", DROP_JOBS_PER_VISITOR: "20" }, // every test comes from one address
  },
});
