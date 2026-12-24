/*
 * The app around the links: what happens when it is closed, out of sight, asked to stop, or used with the phone's own files.
 * node android/test/app.mjs <folder for results> [part of a name]
 */
import { execFileSync } from "node:child_process";
import { APP, adb, again, choose, close, inspect, nodes, pasted, quiet, saved, seconds, share, shell, shot, start, tap, wait, words } from "./phone.mjs";

const only = (process.argv[3] ?? "").toLowerCase();
const FILM = "https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4"; // ten minutes, 62 MB
const SMALL = "https://archive.org/details/testmp3testfile";
const row = (page) => page.locator("li", { has: page.getByRole("button", { name: /^(Cancel|Retry|Delete) / }) }).first();
const text = async (page) => (await row(page).innerText()).replace(/\s+/g, " ").slice(0, 120);
const press = (page) => page.locator("form button[type=submit]").click();
const downloads = () => shell("ls -1 /sdcard/Download/ 2>/dev/null").split("\n").filter(Boolean);
const FILM_NAME = /big_buck_bunny|Starting|downloads$/;
/** Android's list of notifications, with DROP's opened as far as it goes. */
async function notifications() {
  shell("cmd statusbar expand-notifications"); await wait(2000);
  const all = nodes(), own = all.find((n) => n.app === "com.android.systemui" && FILM_NAME.test(n.text));
  const arrow = own && all.filter((n) => /^Expand$/i.test(n.desc)).sort((a, b) => Math.abs(a.y - own.y) - Math.abs(b.y - own.y))[0];
  if (arrow) { shell(`input tap ${arrow.x} ${arrow.y}`); await wait(1200); }
  const now = nodes().filter((n) => n.app === "com.android.systemui"), from = now.findIndex((n) => FILM_NAME.test(n.text));
  return from < 0 ? "" : now.slice(Math.max(0, from - 3), from + 6).map((n) => n.text || n.desc).filter(Boolean).join(" | ");
}
const processes = () => shell("ps -A -o PID,ARGS").split("\n").filter((line) => line.includes("libdrop_")).map((line) => line.trim().slice(0, 150));
let page;

const CASES = {
  "a link shared while the app is closed": async () => {
    page = await start(share(SMALL)); await pasted(page, SMALL); await press(page);
    const asked = await tap(/^allow$/i, 8000); // whether DROP may show notifications, once
    return `${inspect(await saved(page))}${asked ? ", notifications allowed" : ""}`;
  },
  "the Paste button": async () => {
    await page.getByRole("textbox").fill(SMALL);
    await page.getByRole("textbox").evaluate((field) => { field.focus(); field.select(); document.execCommand("cut"); }); // the way a reader copies something
    await page.getByRole("button", { name: "Paste", exact: true }).click();
    await pasted(page, SMALL);
    return (await page.locator("form [aria-live]").innerText()).replace(/\s+/g, " ").slice(0, 80);
  },
  "the back button": async () => {
    const home = page.url();
    await page.getByRole("link", { name: "History" }).click(); await page.waitForURL(/history/);
    shell("input keyevent BACK"); await page.waitForURL(home, { timeout: 5000 });
    shell("input keyevent BACK"); await wait(1500);
    const front = shell("dumpsys activity activities | grep -E 'topResumedActivity|mResumedActivity' || true").trim();
    if (front.includes(APP)) throw new Error(`DROP is still in front: ${front}`);
    shell(`am start -n ${APP}/.MainActivity`); await wait(1500); page = await again(page);
    await page.getByRole("textbox").waitFor();
    return "from History to the start, then out of the app, and in again";
  },
  "other apps get nothing": async () => {
    const port = shell("cat /proc/net/tcp").split("\n").map((l) => l.trim().split(/\s+/)).filter((l) => l[1]?.startsWith("0100007F:") && l[3] === "0A").map((l) => parseInt(l[1].split(":")[1], 16));
    const answers = port.map((p) => `${p}: ${execFileSync("adb", ["shell", `printf 'GET /api/jobs HTTP/1.0\\r\\nHost: 127.0.0.1:${p}\\r\\n\\r\\n' | nc -w 3 127.0.0.1 ${p} | head -1`], { encoding: "utf8" }).trim()}`);
    if (!answers.some((a) => a.includes("403")) || answers.some((a) => a.includes(" 200"))) throw new Error(answers.join(", ") || "no open port was found");
    return answers.join(", ");
  },
  "Google's services stop": async () => {
    // They do for every update. Android then ends all apps that hold on to something of theirs.
    const pid = shell("pidof com.google.android.gms.persistent || true").trim();
    if (!pid) return "this phone has none";
    const held = shell(`dumpsys activity processes ${APP}`).split("\n").filter((line) => line.includes("com.google.android.gms")).map((line) => line.trim().slice(0, 160));
    shell(`su 0 kill -9 ${pid}`); await wait(5000);
    if (page.isClosed()) throw new Error(`DROP was closed together with them. It held on to: ${held.join(" ; ") || "nothing"}`);
    await page.getByRole("textbox").waitFor({ timeout: 5000 });
    return `DROP stays open${held.length ? `, although it held on to: ${held.join(" ; ")}` : " and held on to nothing of theirs"}`;
  },
  "cancel and retry": async () => {
    shell(share(FILM)); await pasted(page, FILM); await choose(page, { mode: "Video", format: "MP4" });
    quiet(); const before = downloads().length;
    await press(page);
    await page.getByRole("button", { name: /^Cancel / }).first().waitFor(); await wait(700); // a fast machine has the film in four seconds
    const at = await text(page);
    await page.getByRole("button", { name: /^Cancel / }).first().click();
    await page.getByRole("button", { name: /^Retry / }).first().waitFor(); await wait(2500);
    const stopped = await text(page); const left = processes().filter((p) => p.includes("worker.py") || p.includes("ffmpeg"));
    if (downloads().length !== before || left.length) throw new Error(`still busy: ${left.join(" ; ")}`);
    await page.getByRole("button", { name: /^Retry / }).first().click();
    return `at "${at}" cancelled: "${stopped}", then ${inspect(await saved(page))}`;
  },
  "in the background, with a notification": async () => {
    shell(share(FILM)); await pasted(page, FILM); await choose(page, { mode: "Audio", format: "MP3" });
    quiet(); const begin = Date.now();
    await press(page); await wait(1500);
    shell("input keyevent HOME"); await wait(1000);
    const seen = await notifications(); shot("notification");
    shell("cmd statusbar collapse");
    const file = await saved(null, 240_000); const took = seconds(begin);
    await wait(1500); const after = await notifications(); shot("notification-done"); shell("cmd statusbar collapse");
    if (!/Cancel|Saved/i.test(seen) || !/Saved to Downloads/.test(after)) throw new Error(`no notification: "${seen}", then "${after}"`);
    return `${inspect(file)} after ${took} s | while working: ${seen} | afterwards: ${after}`;
  },
  "cancelled from the notification": async () => {
    shell(share(FILM)); await pasted(page, FILM); await choose(page, { mode: "Video", format: "WEBM" }); // takes minutes
    quiet(); const before = downloads().length;
    await press(page); await wait(2000);
    shell("input keyevent HOME"); await wait(800); await notifications(); shot("notification-cancel");
    if (!await tap(/^cancel$/i, 8000)) throw new Error(`no Cancel: ${words().slice(0, 200)}`);
    await wait(4000); shell("cmd statusbar collapse"); shell(`am start -n ${APP}/.MainActivity`); await wait(1500);
    const now = await text(page); const left = processes().filter((p) => p.includes("worker.py") || p.includes("ffmpeg"));
    if (!/cancelled/i.test(now) || left.length || downloads().length !== before) throw new Error(`${now} ; ${left.join(" ; ")}`);
    return now;
  },
  "a video from the phone to MP3": async () => {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30", "-f", "lavfi", "-i", "sine=440:sample_rate=48000", "-t", "12", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-b:v", "16M", "-c:a", "aac", "-ac", "2", "phone.mp4"]);
    adb("push", "phone.mp4", "/sdcard/Movies/phone.mp4"); shell("content call --method scan_volume --uri content://media --arg external_primary");
    await page.getByRole("button", { name: "choose files" }).click(); await wait(2500); shot("picker");
    if (!await tap(/^phone(\.mp4)?$/, 15_000)) throw new Error(`the file is not offered: ${words().slice(0, 300)}`);
    await page.locator("form button[type=submit]").waitFor({ timeout: 60_000 }); await choose(page, { mode: "Audio", format: "MP3" });
    quiet(); const begin = Date.now(); await press(page); const file = await saved(page);
    const sound = `${inspect(file)} after ${seconds(begin)} s`;
    await page.getByRole("button", { name: "choose files" }).click(); await wait(2500); await tap(/^phone(\.mp4)?$/, 15_000);
    await page.locator("form button[type=submit]").waitFor({ timeout: 60_000 }); await choose(page, { mode: "Video", format: "MP4", quality: "480p" });
    quiet(); const again = Date.now(); await press(page);
    return `${sound} ; ${inspect(await saved(page))} after ${seconds(again)} s`;
  },
  "nothing keeps running after the app was closed": async () => {
    const before = processes(); shell(`am force-stop ${APP}`); await wait(2500);
    const after = processes(); if (after.length) throw new Error(after.join(" ; "));
    return `${before.length} processes before, none afterwards`;
  },
};

let bad = 0;
if (only) page = await start();
adb("logcat", "-c", "-b", "events");
for (const [name, work] of Object.entries(CASES)) {
  if (!name.toLowerCase().includes(only)) continue;
  try { console.log(`OK  ${name} | ${await work()}`); } catch (problem) {
    bad += 1;
    console.log(`NO  ${name} | ${String(problem.message).split("\n").slice(0, 2).join(" ").slice(0, 400)}`);
    shot(`${name}-problem`);
    shell("cmd statusbar collapse"); shell(`am start -n ${APP}/.MainActivity`); await wait(1000);
    page = await again(page);
  }
}
const stuck = adb("logcat", "-d", "-b", "events").split("\n").filter((line) => line.includes("am_anr") && line.includes(APP));
if (stuck.length) { bad += 1; console.log(`NO  Android said that DROP does not respond: ${stuck[0].slice(0, 300)}`); }
await close();
process.exit(bad ? 1 : 0);
