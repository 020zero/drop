import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Runs against the real server and the built interface, in the Chrome that is already installed. */
const PORT = 8123;
const python = process.platform === "win32" ? "..\\.venv\\Scripts\\python.exe" : "../.venv/bin/python";

export default defineConfig({
  testDir: "e2e",
  timeout: 40_000,
  workers: 4,
  fullyParallel: true,
  reporter: [["list"]],
  globalSetup: "./e2e/fixtures.ts",
  use: { baseURL: `http://localhost:${PORT}`, channel: process.env.CI ? undefined : "chrome", acceptDownloads: true, viewport: { width: 1280, height: 900 } },
  webServer: {
    command: `${python} ../backend/run.py`,
    url: `http://localhost:${PORT}/api/health`,
    env: {
      DROP_PORT: String(PORT), DROP_DATA_DIR: join(tmpdir(), `drop-e2e-${process.pid}`), // Public mode gives every test its own queue.
      DROP_PUBLIC: "1", DROP_JOBS_PER_VISITOR: "90", DROP_UPLOADS_PER_VISITOR: "20", DROP_MIN_FREE_DISK_MB: "500", DROP_CONCURRENT_JOBS: "3", DROP_JOBS_PER_MINUTE: "5000", DROP_PROBES_PER_MINUTE: "5000", DROP_UPLOADS_PER_MINUTE: "5000",
    },
  },
});
