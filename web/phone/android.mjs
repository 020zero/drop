/*
 * Uses the website in the real Chrome of a connected Android phone or emulator: real touches, Android's own file
 * picker, and a look at the files that arrive in the Downloads folder.
 *   node web/phone/android.mjs <folder with test files> <folder for results> [part of a name]
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { _android: android } = createRequire(import.meta.url)("@playwright/test");
const [, , media = "media", out = "results", only = ""] = process.argv;
const SITE = (process.env.SITE ?? "https://020zero.github.io/drop/").replace(/\/*$/, "/");
mkdirSync(out, { recursive: true });
const adb = (...args) => execFileSync("adb", args, { encoding: "utf8", maxBuffer: 1 << 28 });
const shell = (command) => adb("shell", command);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const plain = (text) => text.replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** Everything Android shows right now, also outside the page. */
function nodes() {
  for (let i = 0; i < 4; i++) try {
    shell("uiautomator dump /sdcard/window.xml >/dev/null 2>&1");
    return [...shell("cat /sdcard/window.xml").matchAll(/<node [^>]*>/g)].map(([node]) => {
      const get = (key) => plain(node.match(new RegExp(` ${key}="([^"]*)"`))?.[1] ?? "");
      const [x1, y1, x2, y2] = get("bounds").match(/-?\d+/g).map(Number);
      return { text: get("text"), desc: get("content-desc"), id: get("resource-id"), app: get("package"), kind: get("class"), x: (x1 + x2) >> 1, y: (y1 + y2) >> 1, left: x1, top: y1, width: x2 - x1, height: y2 - y1 };
    });
  } catch { /* it refuses while something moves */ }
  return [];
}
const words = () => [...new Set(nodes().map((n) => n.text || n.desc).filter(Boolean))];
async function tapOn(test, within = 15_000) {
  const until = Date.now() + within;
  do {
    const node = nodes().find((n) => n.width > 0 && test(n));
    if (node) { shell(`input tap ${node.x} ${node.y}`); return node; }
    await wait(500);
  } while (Date.now() < until);
  return null;
}
const named = (pattern) => (n) => pattern.test(n.text) || pattern.test(n.desc);
let shots = 0;
const shot = (name) => writeFileSync(join(out, `${String(++shots).padStart(2, "0")}-${name}.png`), execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 1 << 28 }));

const [device] = await android.devices();
if (!device) throw new Error("no phone connected");
const context = await device.launchBrowser({ hasTouch: true });
let page = context.pages()[0] ?? await context.newPage();
page.setDefaultTimeout(30_000);
const said = [];
page.on("console", (message) => { if (["error", "warning"].includes(message.type())) said.push(message.text().slice(0, 300)); });
page.on("pageerror", (error) => said.push(`page: ${error}`));

/** A finger on the page. Android's own windows are touched with adb. */
const touch = async (locator) => { await locator.scrollIntoViewIfNeeded(); await locator.tap(); };

async function open(path = "") {
  // What an earlier attempt left open would lie above the page.
  await tapOn(named(/^Got it$/), 1);
  for (let i = 0; i < 4 && !nodes().some((n) => n.kind === "android.webkit.WebView" || n.desc === "Web View"); i++) { shell("input keyevent BACK"); await wait(900); }
  await page.goto(SITE + path, { waitUntil: "load" });
  await page.evaluate(() => localStorage.clear()); // what the case before had chosen
  await page.reload({ waitUntil: "load" });
  await page.getByRole("button", { name: "Choose files" }).waitFor();
  await wait(700);
  const later = nodes().find(named(/^No thanks$/)); // Chrome's own question about notifications
  if (later) { shell(`input tap ${later.x} ${later.y}`); await wait(700); }
}

/** Android's own picker shows pictures and videos without their names. */
const LOOKS = { "phone.mp4": /^Video .* 00:12$/, "iphone.mov": /^Video .* 00:08$/, "long.mp4": /^Video .* 00:24$/, "huge.mp4": /^Video .* 09:00$/, "photo12.jpg": /^Photo .* Jan 12, /, "photo48.jpg": /^Photo .* Apr 8, / };

/** Through whatever Android offers for choosing a file. */
async function pick(file) {
  await touch(page.getByRole("button", { name: "Choose files" }));
  await wait(1200);
  const name = file.replace(/\.\w+$/, "");
  let searched = false;
  for (let step = 0; step < 9; step++) {
    const seen = nodes().filter((n) => n.width > 0 && n.kind !== "android.webkit.WebView");
    const hit = seen.find((n) => (n.text === file || (!searched && n.text === name) || (n.desc.includes(file) && !n.desc.startsWith("Preview")) || LOOKS[file]?.test(n.desc)) && n.app !== "com.android.chrome");
    if (hit) {
      shell(`input tap ${hit.x} ${hit.y}`);
      await wait(900);
      await tapOn((n) => /^(Open|Select|Done|OK|Add( \(\d+\))?)$/i.test(n.text) && n.app !== "com.android.chrome", 1500);
      return;
    }
    const search = !searched && seen.find((n) => n.app.includes("documentsui") && n.desc === "Search"); // the list itself only shows what is new
    if (search) { searched = true; shell(`input tap ${search.x} ${search.y}`); await wait(900); shell(`input text ${name}`); await wait(1800); continue; }
    // "Photos & videos" also leads to all other files, when a page takes those too.
    const next = seen.find(named(/^(While using the app|Allow)$/i)) ?? seen.find(named(/^(Photos & videos|Media picker)$/i)) ?? seen.find(named(/^(Files|My Files|Browse.*|Audio|Music|Documents|Show roots)$/i));
    if (step > 1 || !LOOKS[file]) { console.log("   on screen:", [...new Set(seen.map((n) => n.text || n.desc).filter(Boolean))].join(" | ").slice(0, 300)); shot(`picker-${file}-${step}`); }
    if (next) shell(`input tap ${next.x} ${next.y}`); else if (step > 3) shell("input swipe 540 1700 540 900 300");
    await wait(1200);
  }
  throw new Error(`${file} could not be chosen: ${words().join(" | ").slice(0, 200)}`);
}

const saved = () => shell("ls -1 /sdcard/Download 2>/dev/null").split("\n").map((l) => l.trim()).filter((l) => l && !/\.crdownload$|^\.pending/.test(l));

function inspect(name) {
  const file = join(out, name.replace(/[\\/:*?"<>|]/g, "_"));
  adb("pull", `/sdcard/Download/${name}`, file);
  const about = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_streams", "-show_format", file]));
  try { execFileSync("ffmpeg", ["-v", "error", "-xerror", "-i", file, "-f", "null", "-"], { stdio: "pipe" }); } catch (error) { throw new Error(`${name} is damaged: ${String(error.stderr).slice(0, 160)}`); }
  return `${name}: ${about.streams.map((s) => s.codec_name + (s.width ? ` ${s.width}x${s.height}${s.side_data_list?.some((d) => d.rotation) ? " turned" : ""}` : s.sample_rate ? ` ${s.sample_rate} Hz` : "")).join(" + ")}, ${Number(about.format.duration ?? 0).toFixed(1)} s, ${(about.format.size / 1e6).toFixed(2)} MB, plays to the end`;
}

async function choose({ mode, format, quality }) {
  if (mode) await touch(page.getByRole("button", { name: mode, exact: true }));
  for (const [label, value] of [["Format", format], ["Quality", quality]]) if (value) {
    await touch(page.getByRole("combobox", { name: label, exact: true }));
    const option = page.getByRole("option", { name: new RegExp("^" + value) }).first();
    await option.waitFor();
    await wait(250);
    await touch(option);
    await wait(250);
  }
}
const submit = () => touch(page.locator("form button[type=submit]"));
const row = () => page.locator("li", { has: page.getByRole("button", { name: /^(Cancel|Retry|Delete) / }) }).first();
const rowText = async () => (await row().innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);

/** Waits for the row to end and for the file to arrive. */
async function finish(before, within = 180_000) {
  const start = Date.now();
  while (Date.now() - start < within) {
    const fresh = saved().filter((name) => !before.includes(name));
    if (fresh.length) return { seconds: (Date.now() - start) / 1000, files: fresh };
    if (await page.locator("li p.text-error, li .text-error").count()) throw new Error(`failed: ${await page.locator("li p.text-error, li .text-error").first().innerText()}`);
    const ask = nodes().find(named(/^(Download|Download again|Allow|Continue)$/));
    if (ask && ask.app === "com.android.chrome" && ask.kind !== "android.view.View") { console.log(`   Chrome asks: ${words().join(" | ").slice(0, 240)}`); shot("chrome-asks"); shell(`input tap ${ask.x} ${ask.y}`); }
    await wait(700);
  }
  throw new Error(`nothing arrived within ${within / 1000} s, the row says: ${await rowText()}`);
}

const memory = () => { const total = shell("dumpsys meminfo com.android.chrome 2>/dev/null | grep -E 'TOTAL PSS|TOTAL:' | head -1"); const tabs = shell("dumpsys meminfo 2>/dev/null | grep -i 'sandboxed_process' | head -3"); return `${total.trim().replace(/\s+/g, " ")} ; ${tabs.trim().replace(/\s+/g, " ").slice(0, 200)}`; };

const CASES = {
  "first look": async () => {
    await open();
    shot("start");
    const facts = await page.evaluate(() => ({ agent: navigator.userAgent, width: innerWidth, height: innerHeight, over: document.documentElement.scrollWidth - innerWidth, encoder: typeof VideoEncoder, sound: typeof AudioEncoder, disk: Boolean(navigator.storage?.getDirectory), wake: "wakeLock" in navigator, share: "share" in navigator, memory: navigator.deviceMemory, cores: navigator.hardwareConcurrency }));
    console.log("  ", JSON.stringify(facts));
    const small = await page.evaluate(() => [...document.querySelectorAll("button, a, input:not([hidden]), textarea, [role=combobox]")].map((e) => [e.getAttribute("aria-label") || e.textContent.trim().slice(0, 30), e.getBoundingClientRect()]).filter(([, r]) => r.width && (r.height < 40 || r.width < 40)).map(([n, r]) => `${n} ${Math.round(r.width)}x${Math.round(r.height)}`));
    console.log("   smaller than a fingertip:", small.join(", ") || "nothing");
    const codecs = await page.evaluate(async () => { const out = {}; for (const [n, c] of Object.entries({ h264: "avc1.640028", h264base: "avc1.42001f", hevc: "hvc1.1.6.L93.B0", vp9: "vp09.00.10.08", av1: "av01.0.04M.08" })) { const e = await VideoEncoder.isConfigSupported({ codec: c, width: 1280, height: 720, bitrate: 3e6, framerate: 30 }).then((r) => r.supported, () => false); const d = await VideoDecoder.isConfigSupported({ codec: c }).then((r) => r.supported, () => false); out[n] = `${e ? "writes" : "-"}/${d ? "reads" : "-"}`; } for (const [n, c] of Object.entries({ aac: "mp4a.40.2", opus: "opus" })) out[n] = await AudioEncoder.isConfigSupported({ codec: c, sampleRate: 48000, numberOfChannels: 2, bitrate: 128e3 }).then((r) => (r.supported ? "writes" : "-"), () => "-"); return out; });
    console.log("   this Chrome's own codecs:", JSON.stringify(codecs));
    if (facts.over > 0) throw new Error(`the page is ${facts.over} px too wide`);
  },
  "what this phone can write": async () => {
    await open();
    for (const line of await page.evaluate(async () => {
      const out = [];
      for (const [name, codec] of [["High", "avc1.640028"], ["Main", "avc1.4d0028"], ["Baseline", "avc1.42e028"]]) for (const [width, height] of [[1920, 1080], [1080, 1920], [1920, 1088], [1280, 720], [854, 480], [480, 854], [640, 360], [606, 1080]]) {
        const config = { codec, width, height, bitrate: 4e6, framerate: 30 };
        if (!(await VideoEncoder.isConfigSupported(config).catch(() => ({}))).supported) { out.push(`${name} ${width}x${height}: not offered`); continue; }
        let frames = 0, wrong = "", known = "";
        const encoder = new VideoEncoder({ output: (_, about) => { frames += 1; known ||= about?.decoderConfig?.codec ?? ""; }, error: (e) => { wrong = e.message; } });
        encoder.configure(config);
        const canvas = new OffscreenCanvas(width, height), draw = canvas.getContext("2d"), start = performance.now();
        for (let i = 0; i < 30 && !wrong; i++) {
          draw.fillStyle = `hsl(${i * 12} 80% 50%)`; draw.fillRect(0, 0, width, height);
          const frame = new VideoFrame(canvas, { timestamp: i * 33333 }); encoder.encode(frame, { keyFrame: !i }); frame.close();
          while (encoder.encodeQueueSize > 5 && !wrong) await new Promise((done) => setTimeout(done, 5));
        }
        const late = await Promise.race([encoder.flush().then(() => "", (e) => { wrong ||= e.message; return ""; }), new Promise((done) => setTimeout(() => done("never finished"), 8000))]);
        out.push(`${name} ${width}x${height}: ${wrong || late || `${frames} of 30 pictures, ${Math.round(30000 / (performance.now() - start))} a second, ${known}`}`);
        if (encoder.state !== "closed") encoder.close();
      }
      return out;
    })) console.log("  ", line);
  },
  "a song to WAV": async () => { await open("audio-converter/"); await pick("song.mp3"); await page.locator("form button[type=submit]").waitFor(); await choose({ format: "WAV" }); return go(); },
  "a song on the first page": async () => { await open(); await pick("song.mp3"); await page.locator("form button[type=submit]").waitFor(); return go(); },
  "phone video to MP3": async () => { await open(); await pick("phone.mp4"); await page.getByRole("button", { name: "Audio", exact: true }).waitFor(); await wait(400); shot("chosen"); await choose({ mode: "Audio", format: "MP3" }); shot("mp3-ready"); return go(); },
  "phone video compressed": async () => { await open("video-compressor/"); await pick("phone.mp4"); await page.locator("form button[type=submit]").waitFor(); await wait(400); shot("compress-ready"); return go(); },
  "phone video to 360p": async () => { await open(); await pick("phone.mp4"); await page.getByRole("button", { name: "Video", exact: true }).waitFor(); await choose({ mode: "Video", format: "MP4", quality: "360p" }); return go(); },
  "iPhone video (HEVC) to MP4": async () => { await open("mov-to-mp4/"); await pick("iphone.mov"); await page.locator("form button[type=submit]").waitFor(); return go(); },
  "photo to WEBP": async () => { await open(); await pick("photo12.jpg"); await page.getByRole("button", { name: "Image", exact: true }).waitFor(); await choose({ format: "WEBP" }); return go(); },
  "48 megapixel photo to JPG": async () => { await open(); await pick("photo48.jpg"); await page.getByRole("button", { name: "Image", exact: true }).waitFor(); await choose({ format: "JPG" }); return go(); },
  "cancel and retry": async () => {
    await open(); await pick("phone.mp4"); await page.getByRole("button", { name: "Video", exact: true }).waitFor(); await choose({ mode: "Video", format: "MP4", quality: "480p" });
    const before = saved();
    await submit();
    await page.getByRole("button", { name: /^Cancel / }).waitFor(); await wait(900);
    await touch(page.getByRole("button", { name: /^Cancel / }));
    await page.getByRole("button", { name: /^Retry / }).waitFor();
    console.log("   after Cancel:", await rowText());
    await wait(2500);
    if (saved().length !== before.length) throw new Error("a cancelled conversion still saved a file");
    await touch(page.getByRole("button", { name: /^Retry / }));
    const done = await finish(before);
    return { ...done, checked: done.files.map(inspect) };
  },
  "in the background": async () => {
    await open(); await pick("long.mp4"); await page.getByRole("button", { name: "Video", exact: true }).waitFor(); await choose({ mode: "Video", format: "MP4", quality: "480p" });
    const before = saved();
    await submit(); await wait(4000);
    const started = await rowText();
    shell("input keyevent HOME"); await wait(25_000);
    shell("am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n com.android.chrome/com.google.android.apps.chrome.Main"); await wait(1500);
    console.log(`   before: ${started}\n   after 25 s elsewhere: ${await rowText()}`);
    shot("back-again");
    const done = await finish(before, 400_000);
    return { ...done, checked: done.files.map(inspect) };
  },
  "screen stays on": async () => {
    const usual = shell("settings get system screen_off_timeout").trim();
    shell("settings put system screen_off_timeout 15000");
    try {
      await open(); await pick("long.mp4"); await page.getByRole("button", { name: "Video", exact: true }).waitFor(); await choose({ mode: "Video", format: "MP4", quality: "480p" });
      const before = saved();
      await submit();
      let awake = "Awake", seconds = 0;
      for (; awake === "Awake" && seconds < 32; seconds += 2) {
        await wait(2000);
        const now = /mWakefulness=(\w+)/.exec(shell("dumpsys power | grep mWakefulness="))?.[1];
        if (!await page.getByRole("button", { name: /^Cancel/ }).count()) break; // with the work done, the screen may go off
        awake = now; // the work was still going on after this look
      }
      console.log(`   after ${seconds} s without a touch the phone is ${awake}; ${await rowText()}`);
      if (awake === "Awake" && seconds < 20) console.log("   the conversion was over before the screen could go off, so this says nothing about the screen");
      shell("input keyevent WAKEUP"); shell("wm dismiss-keyguard"); await wait(1500);
      const done = await finish(before, 400_000);
      if (awake !== "Awake") throw new Error(`the screen went off during the conversion, which then took ${done.seconds.toFixed(0)} s more`);
      return { ...done, checked: done.files.map(inspect) };
    } finally { shell(/^\d+$/.test(usual) ? `settings put system screen_off_timeout ${usual}` : "settings delete system screen_off_timeout"); shell("input keyevent WAKEUP"); shell("wm dismiss-keyguard"); }
  },
  "1 GB video to MP3": async () => { await open(); await pick("huge.mp4"); await page.getByRole("button", { name: "Audio", exact: true }).waitFor({ timeout: 90_000 }); await choose({ mode: "Audio", format: "MP3" }); const result = await go(400_000); console.log("   memory:", memory()); return result; },
  "1 GB video kept as it is": async () => { await open(); await pick("huge.mp4"); await page.getByRole("button", { name: "Video", exact: true }).waitFor({ timeout: 90_000 }); await choose({ mode: "Video", format: "MKV" }); const result = await go(400_000); console.log("   memory:", memory()); return result; },
  "Bluesky link to MP4": async () => { await open(); await page.getByRole("textbox").fill("https://bsky.app/profile/blender.org/post/3n2lt5lsynl2b"); await page.getByRole("button", { name: "Video", exact: true }).waitFor(); shot("link-ready"); return go(); },
  "YouTube link": async () => { await open(); await page.getByRole("textbox").fill("https://www.youtube.com/watch?v=aqz-KE-bpKQ"); await wait(2500); shot("youtube"); console.log("   the page says:", (await page.locator("form").innerText()).replace(/\s+/g, " ").slice(0, 300)); },
};
const SMALL = "https://download.blender.org/durian/trailer/sintel_trailer-480p.mp4"; // Sintel, (c) Blender Foundation, CC BY 3.0
const read = async (link) => {
  await open(); await page.getByRole("textbox").fill(link);
  const said = page.locator("form [role=alert]");
  await page.locator("form .meta").first().or(said).waitFor({ timeout: 90_000 });
  if (await said.isVisible()) throw new Error(`the page says: ${await said.innerText()}`);
};
/** Plays the server's file in this Chrome for a moment. */
const plays = async () => console.log("   plays here:", JSON.stringify(await page.evaluate(async () => {
  const { jobs } = await (await fetch("/api/jobs")).json(), job = jobs.at(-1);
  const player = document.createElement("video"); player.muted = true;
  player.src = URL.createObjectURL(await (await fetch(`/api/jobs/${job.id}/files/0`)).blob());
  await player.play(); await new Promise((done) => setTimeout(done, 3000));
  return { name: job.files[0].name, second: player.currentTime, of: player.duration, width: player.videoWidth, height: player.videoHeight, error: player.error?.message ?? null };
})));
/** With SERVER=1 instead of the others: the website with a DROP server behind the same address. */
const LINKS = {
  "link to MP4": async () => { await read(SMALL); await choose({ mode: "Video", format: "MP4" }); shot("link-ready"); const done = await go(); await plays(); return done; },
  "link to MP3": async () => { await read(SMALL); await choose({ mode: "Audio", format: "MP3" }); shot("link-mp3"); const done = await go(); await plays(); return done; },
  "link, cancelled and retried": async () => {
    await read(SMALL.replace("480p", "720p")); await choose({ mode: "Video", format: "WEBM", quality: "Up to 360p" });
    const before = saved(), seen = [];
    await submit();
    await page.getByRole("button", { name: /^Cancel / }).waitFor();
    for (let i = 0; i < 40 && new Set(seen).size < 3; i++) { const now = await page.locator("li [role=progressbar]").first().getAttribute("aria-valuenow", { timeout: 2000 }).catch(() => null); if (now) seen.push(now); await wait(300); }
    console.log("   progress seen:", [...new Set(seen)].join(", ")); shot("progress");
    await touch(page.getByRole("button", { name: /^Cancel / })); await page.getByRole("button", { name: /^Retry / }).waitFor();
    console.log("   after Cancel:", await rowText()); await wait(2500);
    if (saved().length !== before.length) throw new Error("a cancelled download still saved a file");
    await touch(page.getByRole("button", { name: /^Retry / }));
    const done = await finish(before, 300_000);
    return { ...done, checked: done.files.map(inspect) };
  },
  "own video to MP3, without the server": async () => { const sent = []; page.on("request", (r) => r.url().includes("/api/") && r.method() !== "GET" && sent.push(r.url())); await open(); await pick("phone.mp4"); await page.getByRole("button", { name: "Audio", exact: true }).waitFor(); await choose({ mode: "Audio", format: "MP3" }); const done = await go(); if (sent.length) throw new Error(`sent ${sent}`); console.log("   nothing was sent to the server"); return done; },
  "YouTube video": async () => { await read("https://www.youtube.com/watch?v=aqz-KE-bpKQ"); await choose({ mode: "Audio", format: "MP3" }); return go(); },
  "YouTube Short": async () => { await read("https://www.youtube.com/shorts/MT8tg5b3b8E"); await choose({ mode: "Video", format: "MP4" }); return go(); },
  "Instagram Reel": async () => { await read("https://www.instagram.com/reel/DhDcixoBYKn/"); await choose({ mode: "Video", format: "MP4" }); return go(); },
};
async function go(within) {
  const before = saved();
  const pressed = Date.now();
  await submit();
  await wait(300);
  const at = (Date.now() - pressed) / 1000;
  const done = await finish(before, within);
  shot("done");
  await wait(600);
  return { seconds: done.seconds + at, files: done.files, checked: done.files.map(inspect) };
}

console.log("offers files:", [...shell("cmd package query-activities --brief -a android.intent.action.GET_CONTENT -c android.intent.category.OPENABLE -t 'audio/*'").matchAll(/^\s+(\S+\/\S+)$/gm)].map((m) => m[1]).join(", "));
console.log(readdirSync(media).join(", "), "|", shell("getprop ro.build.version.release").trim(), "|", shell("dumpsys package com.android.chrome | grep versionName | head -1").trim());
let bad = 0;
const [part, parts] = (process.env.PART ?? "1/1").split("/").map(Number);
for (const [index, [name, work]] of Object.entries(process.env.SERVER ? LINKS : CASES).entries()) {
  if (index % parts !== part - 1) continue;
  if (!name.toLowerCase().includes(only.toLowerCase())) continue;
  said.length = 0;
  const start = Date.now();
  try {
    const result = await work();
    console.log(`OK  ${name}${result ? ` | ${result.seconds.toFixed(1)} s | ${result.checked.join(" ; ")}` : ""}`);
  } catch (error) {
    bad += 1;
    console.log(`NO  ${name} (${((Date.now() - start) / 1000).toFixed(0)} s) | ${String(error.message).split("\n").slice(0, 3).join(" ").slice(0, 400)}`);
    try { shot(`problem-${name.replace(/\W+/g, "-")}`); console.log("   on screen:", words().join(" | ").slice(0, 400)); } catch { /* nothing to show */ }
  }
  if (said.length) console.log("   console:", [...new Set(said)].slice(0, 4).join(" || "));
}
console.log(shell("ls -la /sdcard/Download"));
await context.close().catch(() => undefined);
process.exit(bad ? 1 : 0);
