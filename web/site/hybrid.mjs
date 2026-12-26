/*
 * The website and DROP's server on one address, for this computer only: node site/hybrid.mjs [port]
 * Build it first: DROP_SITE_BASE= NEXT_PUBLIC_DROP_HOSTED=1 NEXT_PUBLIC_DROP_API=same npm run build:site
 * On a real server, Caddyfile and compose.public.yaml do the same.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SITE, "../..");
const [port = "8140"] = process.argv.slice(2);
const behind = String(Number(port) + 1);
const python = process.env.DROP_PYTHON ?? [".venv/Scripts/python.exe", ".venv/bin/python"].map((path) => join(ROOT, path)).find(existsSync) ?? "python3";
const env = { ...process.env, DROP_SITE_BASE: "" };
const parts = [
  // Its own folder for data, and the rules for strangers, as on a real server.
  spawn(python, [join(ROOT, "backend/run.py")], { stdio: "inherit", env: { DROP_DATA_DIR: join(tmpdir(), "drop-hybrid"), ...env, DROP_PUBLIC: "1", DROP_PORT: behind, DROP_BIND: "127.0.0.1", DROP_ALLOWED_HOSTS: "localhost,127.0.0.1" } }),
  spawn(process.execPath, [join(SITE, "serve.mjs"), port, `http://127.0.0.1:${behind}`], { stdio: "inherit", env }),
];
const stop = () => { parts.forEach((part) => part.kill()); process.exit(); };
parts.forEach((part) => part.on("exit", stop));
process.on("SIGINT", stop).on("SIGTERM", stop);
