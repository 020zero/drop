/*
 * The app around the links: what happens when it is closed, out of sight, asked to stop, or used with the phone's own files.
 * node android/test/app.mjs <folder for results> [part of a name]
 */
import { execFileSync } from "node:child_process";
import { APP, adb, again, choose, close, inspect, nodes, pasted, ports, quiet, said, saved, seconds, share, shell, shot, start, tap, wait, words } from "./phone.mjs";

const only = new RegExp(process.argv[3] ?? "", "i");
const FILM = "https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4"; // ten minutes, 62 MB
const SMALL = "https://archive.org/details/testmp3testfile";
const row = (page) => page.locator("li", { has: page.getByRole("button", { name: /^(Cancel|Retry|Delete) / }) }).first();
const text = async (page) => (await row(page).innerText()).replace(/\s+/g, " ").slice(0, 120);
const press = (page) => page.locator("form button[type=submit]").click();
const downloads = () => shell("ls -1 /sdcard/Download/ 2>/dev/null").split("\n").filter(Boolean);
const FILM_NAME = /big_buck_bunny|Starting|downloads$|DROP was stopped/;
/** Android's list of notifications, with DROP's opened as far as it goes. */
async function notifications() {
  shell("cmd statusbar expand-notifications"); await wait(2000);
  for (let i = 0; i < 3; i++) { // several of them are folded into one, which has to be opened first
    const all = nodes(), own = all.find((n) => n.app === "com.android.systemui" && FILM_NAME.test(n.text));
    if (!own || all.some((n) => /^cancel$/i.test(n.text))) break;
    const arrow = all.filter((n) => /^Expand$/i.test(n.desc)).sort((a, b) => Math.abs(a.y - own.y) - Math.abs(b.y - own.y))[0];
    if (!arrow) break;
    shell(`input tap ${arrow.x} ${arrow.y}`); await wait(1200);
  }
  const now = nodes().filter((n) => n.app === "com.android.systemui"), from = now.findIndex((n) => FILM_NAME.test(n.text));
  return from < 0 ? "" : now.slice(Math.max(0, from - 3), from + 6).map((n) => n.text || n.desc).filter(Boolean).join(" | ");
}
/** Home. On a busy phone it takes a moment until that is in front, and then another until Android tells DROP that nobody sees it any more. */
async function leave() {
  shell("input keyevent HOME");
  for (let i = 0; i < 20 && shell("dumpsys activity activities | grep -E 'topResumedActivity|mResumedActivity' || true").includes(APP); i++) await wait(500);
  const stopped = () => /state=(STOPPED|DESTROYED)/.test(shell(`dumpsys activity activities | grep -A 80 'Hist .*${APP}' | grep -m 1 -oE 'state=[A-Z_]+' || true`));
  for (let i = 0; i < 24 && !stopped(); i++) await wait(500);
  await wait(800);
}
/** Nothing of a download that ended may keep running. */
const busy = () => processes().filter((line) => line.includes("worker.py") || line.includes("ffmpeg"));
/** Waits for a notification about DROP that says this. */
async function told(pattern) {
  for (let i = 0; ; i++) {
    const now = await notifications();
    if (pattern.test(now)) return now;
    if (i > 5) throw new Error(`the notifications say "${now}", and there is still ${processes().join(" ; ") || "nothing"} | in front: ${shell("dumpsys activity activities | grep -E 'topResumedActivity|mResumedActivity' || true").trim()}`);
    shell("cmd statusbar collapse"); await wait(1500);
  }
}
/** A download that failed can be tried again. It is then cancelled, so that it does not count as a failure of the next test. */
async function retried(page) {
  const button = (name) => page.getByRole("button", { name }).first();
  await button(/^Retry /).click(); await button(/^Cancel /).waitFor(); await wait(700); await button(/^Cancel /).click(); await button(/^Retry /).waitFor();
}
/** Android's file picker drops a press while its list is still being loaded. */
async function pick(name) {
  for (let i = 0; i < 5; i++) {
    if (!await tap(name, 15_000)) throw new Error(`the file is not offered: ${words().slice(0, 300)}`);
    await wait(2500); if (!nodes().some((n) => n.app.includes("documentsui"))) return;
  }
  throw new Error(`the file picker does not close: ${words().slice(0, 300)}`);
}
const processes = () => shell("ps -A -o PID,ARGS").split("\n").filter((line) => line.includes("libdrop_")).map((line) => line.trim().slice(0, 400));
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
  "a 4K video": async () => {
    // YouTube has more than 1080p only in formats that many phones cannot play. YouTube refuses the machines this runs on, so its answer is put in the place of another one.
    const has = [[2160, 60, ["av1", "vp9"]], [1440, 60, ["av1", "vp9"]], [1080, 60, ["av1", "h264", "vp9"]], [720, 60, ["av1", "h264", "vp9"]], [480, 30, ["av1", "h264", "vp9"]]];
    await page.evaluate((has) => {
      const real = window.fetch;
      window.put = { asked: [], back: () => { window.fetch = real; } };
      window.fetch = async (address, how) => {
        if (how?.method === "POST" && String(address).endsWith("/api/jobs")) { window.put.asked.push(JSON.parse(how.body).options.height); throw new TypeError("not started by this test"); }
        const answer = await real(address, how);
        if (!String(address).endsWith("/api/probe")) return answer;
        const qualities = has.map(([height, fps, codecs]) => ({ height, fps, codecs, size: height * 3e5 }));
        return new Response(JSON.stringify({ ...await answer.json(), qualities }), { status: answer.status, headers: { "Content-Type": "application/json" } });
      };
    }, has);
    try {
      const quality = page.getByRole("combobox", { name: "Quality", exact: true });
      shell(share(FILM)); await pasted(page, FILM); await choose(page, { mode: "Video", format: "MP4" });
      const first = (await quality.innerText()).trim(); await press(page);
      await choose(page, { quality: "2160p" }); shot("4k"); await press(page);
      let asked = [];
      for (let i = 0; i < 20 && asked.length < 2; i++) { await wait(250); asked = await page.evaluate(() => window.put.asked); }
      if (first !== "Best for phones" || asked.join() !== "1080,2160") throw new Error(`"${first}" asked for ${asked.join(", then ") || "nothing"}`);
      await choose(page, { quality: "Best for phones" });
      return `starts with "${first}", which is 1080p, and 2160p can still be chosen`;
    } finally { await page.evaluate(() => window.put.back()); await page.getByRole("textbox").fill(""); }
  },
  "the back button": async () => {
    const home = page.url();
    await page.getByRole("link", { name: "History" }).click(); await page.waitForURL(/history/); await wait(1000);
    const typing = () => /(mInputShown|mDecorViewVisible)=true/.test(shell("dumpsys input_method | grep -E 'mInputShown|mDecorViewVisible' || true"));
    for (let i = 0; i < 10 && typing(); i++) await wait(500); // while the keyboard is there, Back only closes it, as everywhere
    // A busy phone closes the keyboard late, and until then the press belongs to the keyboard. This tells it from a mistake of DROP.
    const keyboard = () => shell("dumpsys input_method | grep -oE '(mDecorViewVisible|mShowInputRequested|mWindowVisible|mInputShown)=[a-z]+' || true").trim().replace(/\s+/g, " ");
    const before = keyboard(); let late = "";
    shell("input keyevent BACK");
    if (!await page.waitForURL(home, { timeout: 5000 }).then(() => true, () => false)) {
      late = `, the first press did nothing (before it: ${before}; after it: ${keyboard()})`; shot("back-did-nothing");
      shell("input keyevent BACK"); await page.waitForURL(home, { timeout: 5000 });
    }
    await wait(1000);
    const first = typing(); shell("input keyevent BACK"); await wait(1500);
    if (first) { shell("input keyevent BACK"); await wait(1500); }
    const front = shell("dumpsys activity activities | grep -E 'topResumedActivity|mResumedActivity' || true").trim();
    if (front.includes(APP)) throw new Error(`DROP is still in front: ${front}`);
    shell(`am start -n ${APP}/.MainActivity`); await wait(4000); page = await again(page);
    await page.getByRole("textbox").waitFor();
    if (await page.evaluate(() => document.hidden)) throw new Error("this is not the window on screen");
    return `from History to the start, then out of the app, and in again${late}`;
  },
  "large text": async () => {
    // Many people set their phone to larger text. The web engine takes that over when the app starts.
    shell("settings put system font_scale 1.3");
    try {
      page = await start(share(SMALL)); await pasted(page, SMALL); shot("large-text");
      const wide = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth, getComputedStyle(document.querySelector("form textarea")).fontSize]);
      if (wide[0] > wide[1]) throw new Error(`the page is ${wide[0]} wide on a screen of ${wide[1]}`);
      return `the field has ${wide[2]}, and nothing is cut off at ${wide[1]} pixels`;
    } finally { shell("settings put system font_scale 1.0"); page = await start(); }
  },
  "the engine was ended": async () => {
    const end = () => {
      const pid = shell("ps -A -o PID,ARGS").split("\n").find((line) => line.includes("backend/run.py")).trim().split(/\s+/)[0];
      quiet(); shell(`run-as ${APP} kill -9 ${pid}`);
    };
    const restarted = async (when) => {
      for (const begin = Date.now(); !said().includes("engine ready"); await wait(300)) if (Date.now() - begin > 30_000) throw new Error(`it did not start again ${when}`);
      await wait(2500); page = await again(page); await page.getByRole("textbox").waitFor();
    };
    end(); await restarted("while DROP was in front");
    shell(share(FILM)); await pasted(page, FILM); await choose(page, { mode: "Video", format: "WEBM" }); await press(page);
    for (let i = 0; i < 120 && !/converting/i.test(await text(page)); i++) await wait(500); // then FFmpeg is at work, and has to end too
    await leave(); end(); await wait(3000);
    const note = await told(/was stopped|Not done/), left = busy(); shot("stopped"); shell("cmd statusbar collapse");
    if (left.length) throw new Error(`still running: ${left.join(" ; ")}`);
    shell(`am start -n ${APP}/.MainActivity`); await restarted("when DROP was opened");
    await retried(page);
    return `it starts again by itself, and in the background a notification says: ${note}`;
  },
  "a download fails while nobody looks": async () => {
    shell(share(FILM)); await pasted(page, FILM); await choose(page, { mode: "Video", format: "WEBM" }); await press(page);
    for (let i = 0; i < 120 && !/converting/i.test(await text(page)); i++) await wait(500);
    await leave(); quiet();
    const worker = processes().find((line) => line.includes("worker.py"));
    if (!worker) throw new Error(`nothing is at work: ${processes().join(" ; ")}`);
    shell(`run-as ${APP} kill -9 ${worker.split(/\s+/)[0]}`); await wait(2000); // as Android does it when memory runs out
    const note = await told(/Not done/), left = busy(); shot("failed"); shell("cmd statusbar collapse");
    if (left.length) throw new Error(`still running: ${left.join(" ; ")}`);
    shell(`am start -n ${APP}/.MainActivity`); await wait(1500); page = await again(page);
    const queue = await text(page); await retried(page);
    return `${note} | in the queue: ${queue}`;
  },
  "other apps get nothing": async () => {
    const answers = ports().map((p) => `${p}: ${shell(`printf 'GET /api/jobs HTTP/1.0\\r\\nHost: 127.0.0.1:${p}\\r\\n\\r\\n' | timeout 10 nc -w 3 127.0.0.1 ${p} | head -1`).trim()}`);
    if (!answers.some((a) => a.includes("403")) || answers.some((a) => a.includes(" 200"))) throw new Error(answers.join(", ") || "no open port was found");
    return answers.join(", ");
  },
  "Google's services stop": async () => {
    // They do for every update. Android then ends all apps that hold on to something of theirs.
    const pid = shell("pidof com.google.android.gms.persistent || true").trim();
    if (!pid) return "this phone has none";
    await wait(6000); // the web engine borrows fonts from them while it starts
    const held = shell(`dumpsys activity processes ${APP}`).split("\n").filter((line) => /com\.google\.android\.gms\/.*provider/i.test(line)).map((line) => line.trim().slice(0, 160));
    shell(`su 0 kill -9 ${pid}`); await wait(5000);
    if (page.isClosed()) throw new Error(`DROP was closed together with them. It held on to: ${held.join(" ; ") || "nothing"}`);
    await page.getByRole("textbox").waitFor({ timeout: 5000 });
    return `DROP stays open${held.length ? `, although it held on to: ${held.join(" ; ")}` : " and held on to nothing of theirs"}`;
  },
  "the licenses": async () => {
    await page.getByRole("link", { name: "Licenses" }).click(); await page.waitForURL(/licenses\.html$/);
    const all = await page.evaluate(() => document.body.innerText); shot("licenses");
    const missing = ["\nffmpeg\n", "\nx264\n", "\nyt-dlp 20", "OpenSSL", "Kotlin", "GNU GENERAL PUBLIC LICENSE", "SIL OPEN FONT LICENSE"].filter((name) => !all.includes(name));
    if (missing.length) throw new Error(`not in there: ${missing.join(", ")}`);
    shell("input keyevent BACK"); await page.getByRole("textbox").waitFor();
    return `${Math.round(all.length / 1000)} KB of text, and back again`;
  },
  "cancel and retry": async () => {
    shell(share(FILM)); await pasted(page, FILM); await choose(page, { mode: "Video", format: "MP4" });
    quiet(); const before = downloads().length;
    await press(page);
    await page.getByRole("button", { name: /^Cancel / }).first().waitFor(); await wait(700); // a fast machine has the film in four seconds
    const at = await text(page);
    await page.getByRole("button", { name: /^Cancel / }).first().click();
    await page.getByRole("button", { name: /^Retry / }).first().waitFor(); await wait(2500);
    const stopped = await text(page); const left = busy();
    if (downloads().length !== before || left.length) throw new Error(`still busy: ${left.join(" ; ")}`);
    await page.getByRole("button", { name: /^Retry / }).first().click();
    return `at "${at}" cancelled: "${stopped}", then ${inspect(await saved(page))}`;
  },
  "in the background, with a notification": async () => {
    shell(share(FILM)); await pasted(page, FILM); await choose(page, { mode: "Audio", format: "MP3" });
    quiet(); const begin = Date.now();
    await press(page); await wait(1500); await leave();
    const seen = await notifications(); shot("notification");
    shell("cmd statusbar collapse");
    const file = await saved(null, 240_000); const took = seconds(begin);
    await wait(1500); const after = await notifications(); shot("notification-done"); shell("cmd statusbar collapse");
    if (!/Cancel|Saved|\.mp3/i.test(seen) || !/Saved to Downloads/.test(after)) throw new Error(`no notification: "${seen}", then "${after}"`);
    return `${inspect(file)} after ${took} s | while working: ${seen} | afterwards: ${after}`;
  },
  "the screen is off and the phone sleeps": async () => {
    // Android then holds back the network and the processor from nearly everything. LONG=best takes a conversion of several minutes.
    const long = process.env.LONG;
    shell(share(FILM)); await pasted(page, FILM); await choose(page, long ? { mode: "Video", format: "WEBM", quality: long === "best" ? "" : long } : { mode: "Audio", format: "MP3" });
    quiet(); const begin = Date.now();
    await press(page); await wait(400);
    shell("dumpsys battery unplug; input keyevent SLEEP"); await wait(600);
    const asked = shell("dumpsys deviceidle enable deep >/dev/null; dumpsys deviceidle force-idle deep").trim().split("\n").pop();
    const state = () => `${shell("dumpsys deviceidle get deep").trim()} and ${shell("dumpsys power | grep -o 'mWakefulness=[A-Za-z]*'").trim().split("\n")[0]}`;
    const before = state(); let file, after;
    try { file = await saved(null, long ? 2_100_000 : 240_000); after = state(); }
    finally { shell(`dumpsys deviceidle unforce >/dev/null; dumpsys battery reset; input keyevent WAKEUP; wm dismiss-keyguard; am start -n ${APP}/.MainActivity`); await wait(2000); }
    return `${inspect(file)} after ${seconds(begin)} s | at the start ${before}, at the end ${after} | ${asked}`;
  },
  "cancelled from the notification": async () => {
    shell(share(FILM)); await pasted(page, FILM); await choose(page, { mode: "Video", format: "WEBM" }); // takes minutes
    quiet(); const before = downloads().length;
    await press(page); await wait(2000);
    let presses = 0;
    // Android makes the button anew whenever the progress changes, and a press right then does nothing or opens DROP.
    while (presses < 3 && !/ cancel \d/.test(said())) {
      await leave(); await notifications(); shot("notification-cancel");
      if (!await tap(/^cancel$/i, 8000)) throw new Error(`no Cancel after ${presses} presses: ${words().slice(0, 200)}`);
      presses++; await wait(2500);
    }
    await wait(1500); shell("cmd statusbar collapse"); shell(`am start -n ${APP}/.MainActivity`); await wait(1500);
    const now = await text(page); const left = busy();
    if (!/cancelled/i.test(now) || left.length || downloads().length !== before) throw new Error(`${now} ; ${presses} presses ; ${said().match(/ cancel.*/g)?.join(" ; ")} ; ${left.join(" ; ")}`);
    return `${now}${presses > 1 ? ` after ${presses} presses` : ""}`;
  },
  "a video from the phone to MP3": async () => {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30", "-f", "lavfi", "-i", "sine=440:sample_rate=48000", "-t", "12", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-b:v", "16M", "-c:a", "aac", "-ac", "2", "phone.mp4"]);
    adb("push", "phone.mp4", "/sdcard/Movies/phone.mp4"); shell("content call --method scan_volume --uri content://media --arg external_primary");
    for (let i = 0; i < 40 && !shell("content query --uri content://media/external/video/media --projection _display_name").includes("phone.mp4"); i++) await wait(500);
    await wait(1500); // Android's file picker does not add what it learns about while it is open
    await page.getByRole("button", { name: "choose files" }).click(); await wait(2500); shot("picker");
    await pick(/^phone(\.mp4)?$/);
    await page.locator("form button[type=submit]").waitFor({ timeout: 60_000 }); await choose(page, { mode: "Audio", format: "MP3" });
    quiet(); const begin = Date.now(); await press(page); const file = await saved(page);
    const sound = `${inspect(file)} after ${seconds(begin)} s`;
    await page.getByRole("button", { name: "choose files" }).click(); await wait(2500); await pick(/^phone(\.mp4)?$/);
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
if (!only.test(Object.keys(CASES)[0])) page = await start(); // the first case starts the app itself
adb("logcat", "-c", "-b", "events");
for (const [name, work] of Object.entries(CASES)) {
  if (!only.test(name)) continue;
  try { console.log(`OK  ${name} | ${await work()}`); } catch (first) {
    let problem = first;
    // A fresh emulator updates Google's services once, and the old web engine in it still holds on to them during its first seconds.
    if (!name.startsWith("Google") && adb("logcat", "-d").includes("in dying proc com.google.android.gms")) try {
      console.log(`    again, because Google's services were updated during: ${name}`);
      page = await start(); console.log(`OK  ${name} | ${await work()}`); continue;
    } catch (second) { problem = second; }
    bad += 1;
    console.log(`NO  ${name} | ${String(problem.message).split("\n").slice(0, 2).join(" ").slice(0, 400)}`);
    shot(`${name}-problem`);
    shell("cmd statusbar collapse"); shell(`am start -n ${APP}/.MainActivity`); await wait(1000);
    page = await again(page);
    await page.getByRole("button", { name: "Clear finished" }).click({ timeout: 3000 }).catch(() => {}); // the next one starts without it
  }
}
const stuck = adb("logcat", "-d", "-b", "events").split("\n").filter((line) => line.includes("am_anr") && line.includes(APP));
if (stuck.length) { bad += 1; console.log(`NO  Android said that DROP does not respond: ${stuck[0].slice(0, 300)}`); }
await close();
process.exit(bad ? 1 : 0);
