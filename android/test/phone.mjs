/* What both tests of the app need: the phone, its own windows, DROP's page inside the app, and a look at saved files. */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { _android: android } = createRequire(join(process.cwd(), "web/package.json"))("@playwright/test");
export const APP = "io.github.zero020.drop";
export const out = process.argv[2] ?? "results";
mkdirSync(out, { recursive: true });
export const adb = (...args) => execFileSync("adb", args, { encoding: "utf8", maxBuffer: 1 << 28, timeout: 120_000 });
export const shell = (command) => adb("shell", command);
/** Where DROP's own programs listen. */
export const ports = () => {
  const uid = shell(`dumpsys package ${APP}`).match(/(?:userId|appId)=(\d+)/)[1];
  return shell("cat /proc/net/tcp").split("\n").map((line) => line.trim().split(/\s+/)).filter((line) => line[3] === "0A" && line[7] === uid).map((line) => parseInt(line[1].split(":")[1], 16));
};
export const wait = (ms) => new Promise((done) => setTimeout(done, ms));
export const seconds = (since) => ((Date.now() - since) / 1000).toFixed(1);
export const shot = (name) => writeFileSync(join(out, `${name.replace(/[^\w.-]+/g, "-")}.png`), execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 1 << 28 }));
export const said = () => adb("logcat", "-d", "-s", "drop:V", "AndroidRuntime:E");
const LOGS = [["drop:V", "AndroidRuntime:E", "ActivityManager:I", "ActivityTaskManager:W", "chromium:W", "lowmemorykiller:V", "cr_*:W"], ["-b", "crash"]];
/** Starts a new log, and keeps the old one in a file. */
export const quiet = (name = "") => {
  for (const kind of LOGS) appendFileSync(join(out, "log.txt"), `\n== ${name} ${kind[0]}\n${adb("logcat", "-d", ...(kind[0] === "-b" ? kind : ["-s", ...kind]))}`);
  adb("logcat", "-c"); adb("logcat", "-c", "-b", "crash");
};

const plain = (text) => text.replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(code)).replaceAll("&amp;", "&");
/** Everything in Android's own windows, with the middle of each part. */
export function nodes() {
  for (let i = 0; i < 4; i++) try {
    shell("rm -f /sdcard/window.xml; uiautomator dump /sdcard/window.xml >/dev/null 2>&1"); // it says nothing when it gives up, and an old file would lead to old places
    return [...shell("cat /sdcard/window.xml").matchAll(/<node [^>]*>/g)].map(([node]) => {
      const get = (key) => plain(node.match(new RegExp(` ${key}="([^"]*)"`))?.[1] ?? "");
      const [x1, y1, x2, y2] = get("bounds").match(/-?\d+/g).map(Number);
      return { text: get("text"), desc: get("content-desc"), app: get("package"), x: (x1 + x2) >> 1, y: (y1 + y2) >> 1, width: x2 - x1 };
    });
  } catch { /* it refuses while something moves */ }
  return [];
}
export const words = () => [...new Set(nodes().map((n) => n.text || n.desc).filter(Boolean))].join(" | ");
export async function tap(pattern, within = 15_000) {
  const until = Date.now() + within;
  do {
    const node = nodes().find((n) => n.width > 0 && (pattern.test(n.text) || pattern.test(n.desc)));
    if (node) { shell(`input tap ${node.x} ${node.y}`); return node; }
    await wait(500);
  } while (Date.now() < until);
  return null;
}

// When the app ends, the line to its page ends too, and the tool for that treats it as a breakdown.
process.on("uncaughtException", (problem) => { if (!["EPIPE", "ECONNRESET"].includes(problem.code)) { console.error(problem); process.exit(1); } });

const [device] = await android.devices();
if (!device) throw new Error("no phone connected");
device.setDefaultTimeout(60_000);

export async function start(...how) {
  shell(`am force-stop ${APP}`);
  quiet();
  const begin = Date.now();
  shell(how.length ? how[0] : `am start -W -n ${APP}/.MainActivity`);
  await wait(1200);
  shot("starting");
  while (!said().includes("engine ready")) { if (Date.now() - begin > 120_000) throw new Error(`the engine did not start:\n${said()}`); await wait(200); }
  const engine = said().match(/engine ready: (.*)/)[1];
  await wait(1500);
  const page = await (await device.webView({ pkg: APP }, { timeout: 120_000 })).page();
  await page.getByRole("textbox").waitFor({ timeout: 90_000 });
  page.setDefaultTimeout(30_000);
  console.log(`started: ${engine}, the field can be used after ${seconds(begin)} s`);
  return page;
}

/** Why a page went away: Android ended the web engine, or DROP itself broke down. */
export const reason = () => adb("logcat", "-d").split("\n").filter((line) => /AndroidRuntime|F DEBUG|the web engine ended|lowmemorykiller|am_kill|Killing \d+|has died|FATAL|Fatal signal/.test(line)).slice(0, 14).map((line) => line.slice(31, 260)).join("\n     ");

export const share = (link) => `am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT '${link.replaceAll("'", "")}' -n ${APP}/.MainActivity`;

export async function pasted(page, link) {
  await page.waitForFunction((wanted) => document.querySelector("form textarea")?.value.includes(wanted), link.slice(0, 40));
  const refused = page.locator("form [role=alert]");
  await Promise.race([
    page.locator("form [aria-live] .meta").first().waitFor({ timeout: 90_000 }),
    refused.first().waitFor({ timeout: 90_000 }).then(async () => { throw new Error(`could not be read: ${await refused.first().innerText()}`); }),
  ]);
}

export async function choose(page, { mode, format, quality }) {
  if (mode) await page.getByRole("button", { name: mode, exact: true }).click();
  for (const [label, value] of [["Format", format], ["Quality", quality]]) if (value) {
    await page.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: new RegExp("^" + value) }).first().click();
  }
}

/** Waits until the app reports a saved file, or the page an error. */
export async function saved(page, within = 240_000) {
  const begin = Date.now();
  const failed = page?.locator("main li .text-error");
  for (;;) {
    const hit = said().match(/saved (.+) to (content:\S+)/);
    if (hit) return { name: hit[1], uri: hit[2] };
    if (await failed?.count()) throw new Error(`failed: ${await failed.first().innerText()}`);
    if (Date.now() - begin > within) throw new Error(`nothing was saved within ${within / 1000} s`);
    await wait(500);
  }
}

/** Fetches the file from the phone's Downloads and plays it to the end. */
export function inspect({ name, uri }) {
  const file = join(out, name.replace(/[\\/:*?"<>|]/g, "_"));
  writeFileSync(file, execFileSync("adb", ["exec-out", "content", "read", "--uri", uri], { maxBuffer: 1 << 30 }));
  const about = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_streams", "-show_format", file]));
  let plays = "plays to the end";
  try { execFileSync("ffmpeg", ["-v", "error", "-xerror", "-i", file, "-f", "null", "-"], { stdio: "pipe" }); } catch (e) { plays = `DAMAGED ${String(e.stderr).slice(0, 160)}`; }
  return `${about.streams.map((s) => s.codec_name + (s.width ? ` ${s.width}x${s.height}` : s.sample_rate ? ` ${s.sample_rate} Hz` : "")).join(" + ")}, ${Number(about.format.duration ?? 0).toFixed(1)} s, ${(about.format.size / 1e6).toFixed(2)} MB, ${plays}`;
}

/** After a problem or a new window: the page as it is now, or a new start if the app is gone. */
export const again = async (page) => {
  if (page?.isClosed() === false) return page;
  const next = page?.context().pages().find((one) => !one.isClosed() && one.url().startsWith("http://127.0.0.1"));
  if (next) { next.setDefaultTimeout(30_000); return next; }
  console.log(`     the page went away: ${reason() || "no reason in the log"}`);
  return start();
};

export const close = () => { quiet("end"); return device.close(); };
