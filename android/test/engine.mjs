/*
 * The oldest Android that DROP installs on. The emulator's web engine is from that time too and cannot show the interface,
 * which real phones get updates for. So the app has to say that, and the engine is asked directly: node android/test/engine.mjs <folder>
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { APP, adb, close, out, quiet, said, seconds, shell, shot, wait, words } from "./phone.mjs";

shell(`am force-stop ${APP}`);
quiet();
const begin = Date.now();
shell(`am start -W -n ${APP}/.MainActivity`);
await wait(2500);
shot("starting");
while (!said().includes("engine ready")) { if (Date.now() - begin > 120_000) throw new Error(`the engine did not start:\n${said()}`); await wait(300); }
console.log(`Android ${shell("getprop ro.build.version.release").trim()}: ${said().match(/engine ready: (.*)/)[1]}`);
const told = words();
console.log("the app says:", told);
shot("old-web-engine");

const pid = shell("ps -A -o PID,ARGS").split("\n").find((line) => line.includes("backend/run.py")).trim().split(/\s+/)[0];
const given = Object.fromEntries(shell(`run-as ${APP} cat /proc/${pid}/environ`).split("\0").filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
// The app keeps its port to itself. Among those of its programs, the server is the one that knows its own address.
const uid = shell(`dumpsys package ${APP}`).match(/userId=(\d+)/)[1];
const ports = shell("cat /proc/net/tcp").split("\n").map((line) => line.trim().split(/\s+/)).filter((line) => line[3] === "0A" && line[7] === uid).map((line) => parseInt(line[1].split(":")[1], 16));
let base;
for (const port of ports) {
  const at = `http://127.0.0.1:${adb("forward", "tcp:0", `tcp:${port}`).trim()}`;
  if ((await fetch(`${at}/api/health`, { headers: { cookie: `drop_key=${given.DROP_ACCESS_KEY}` } }).catch(() => null))?.ok) base = at;
}
if (!base) throw new Error(`no server among ${ports}`);
const call = async (path, body, key = given.DROP_ACCESS_KEY) => {
  const answer = await fetch(base + path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", cookie: `drop_key=${key}` }, body: body && JSON.stringify(body) });
  if (path.includes("/files/")) return Buffer.from(await answer.arrayBuffer());
  return { status: answer.status, ...await answer.json() };
};
console.log("engine:", JSON.stringify((await call("/api/health")).versions), "| wrong key:", (await call("/api/jobs", null, "nope")).status);

let bad = /newer version of Android System WebView/.test(told) ? 0 : 1;
for (const [name, url, options] of [
  ["Instagram reel MP4", "https://www.instagram.com/reel/Chunk8-jurw/", { mode: "video", container: "mp4" }],
  ["Facebook video MP3", "https://www.facebook.com/cnn/videos/10155529876156509/", { mode: "audio", container: "mp3" }],
  ["Pinterest video MP4", "https://www.pinterest.com/pin/664281013778109217/", { mode: "video", container: "mp4" }],
]) try {
  const start = Date.now();
  const media = await call("/api/probe", { url });
  if (media.error) throw new Error(media.error.message);
  const job = (await call("/api/jobs", { items: [{ url: media.url, probe_id: media.probe_id, title: media.title.slice(0, 500) }], options })).jobs[0];
  let now;
  do { await wait(400); now = (await call("/api/jobs")).jobs.find((j) => j.id === job.id); } while (["queued", "running"].includes(now.status));
  if (now.status !== "done") throw new Error(now.error_message);
  const took = seconds(start);
  for (const f of now.files) {
    const file = join(out, f.name.replace(/[\\/:*?"<>|]/g, "_"));
    writeFileSync(file, await call(`/api/jobs/${job.id}/files/${f.position}`));
    const about = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_streams", "-show_format", file]));
    execFileSync("ffmpeg", ["-v", "error", "-xerror", "-i", file, "-f", "null", "-"], { stdio: "pipe" });
    console.log(`OK  ${name} | ${took} s | ${f.name}: ${about.streams.map((s) => s.codec_name + (s.width ? ` ${s.width}x${s.height}` : ` ${s.sample_rate} Hz`)).join(" + ")}, ${Number(about.format.duration).toFixed(1)} s, ${(about.format.size / 1e6).toFixed(2)} MB, plays to the end`);
  }
} catch (problem) { bad += 1; console.log(`NO  ${name} | ${String(problem.message).split("\n")[0].slice(0, 300)}`); }
await close();
process.exit(bad ? 1 : 0);
