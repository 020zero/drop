import { defineConfig } from "@playwright/test";

/**
 * The website as GitHub Pages serves it. No DROP server runs, which is the point. Build it first: npm run build:site
 * To test the published one, set DROP_SITE_URL=https://020zero.github.io/drop/
 */
const PORT = 8130;
const live = process.env.DROP_SITE_URL;
const url = live ?? `http://localhost:${PORT}/drop/`;

export default defineConfig({
  testDir: "e2e-site",
  timeout: 60_000,
  workers: 3,
  fullyParallel: true,
  reporter: [["list"]],
  globalSetup: "./e2e-site/fixtures.ts",
  use: { baseURL: url, acceptDownloads: true, viewport: { width: 1280, height: 900 } },
  projects: [
    { name: "chrome", use: { channel: "chrome" } }, // Chromium alone cannot read H.264 or AAC
    // Fewer encoders are built in there, so these show that the fallbacks work.
    { name: "firefox", use: { browserName: "firefox" }, grep: /@every/ },
    { name: "webkit", use: { browserName: "webkit" }, grep: /@every/ },
  ],
  webServer: live ? undefined : { command: `node site/serve.mjs ${PORT}`, url, reuseExistingServer: false },
});
