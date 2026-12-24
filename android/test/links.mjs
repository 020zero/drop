/*
 * Shares real links to the app on a connected phone or emulator, saves them through the interface, and then
 * looks at the files that arrived in the Downloads folder: node android/test/links.mjs <folder for results> [part of a name]
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { _android: android } = createRequire(join(process.cwd(), "web/package.json"))("@playwright/test");
const [, , out = "results", only = ""] = process.argv;
const APP = "io.github.zero020.drop";
mkdirSync(out, { recursive: true });
const adb = (...args) => execFileSync("adb", args, { encoding: "utf8", maxBuffer: 1 << 28 });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const LINKS = JSON.parse(readFileSync(new URL("./links.json", import.meta.url))).filter((l) => l.name.toLowerCase().includes(only.toLowerCase()));

const [device] = await android.devices();
if (!device) throw new Error("no phone connected");
device.setDefaultTimeout(60_000);
adb("logcat", "-c");
adb("shell", "am", "force-stop", APP);
const begin = Date.now();
adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`);
const ready = () => adb("logcat", "-d", "-s", "drop:I").split("\n").find((l) => l.includes("engine ready"));
while (!ready()) { if (Date.now() - begin > 120_000) throw new Error(`the engine did not start:\n${adb("logcat", "-d", "-s", "drop:V", "AndroidRuntime:E")}`); await wait(200); }
console.log(`first start until the engine answers: ${Date.now() - begin} ms`);
await wait(1500);
const view = await device.webView({ pkg: APP }, { timeout: 120_000 });
const page = await view.page();
await page.getByRole("textbox").waitFor({ timeout: 90_000 });
console.log(`first start until the field can be used: ${Date.now() - begin} ms`);
console.log(adb("logcat", "-d", "-s", "drop:I").split("\n").filter((l) => l.includes("engine ready")).join("\n"));
await device.screenshot({ path: join(out, "start.png") });

const table = [];
for (const { name, link, mode, format, quality } of LINKS) {
  const row = { name };
  try {
    adb("logcat", "-c");
    const start = Date.now();
    adb("shell", `am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT '${link.replaceAll("'", "")}' -n ${APP}/.MainActivity`);
    await page.waitForFunction((wanted) => document.querySelector("form textarea")?.value.includes(wanted), link.slice(0, 40));
    const submit = page.locator("form button[type=submit]");
    const refused = page.locator("form [role=alert]");
    await Promise.race([
      page.locator("form [aria-live] .meta").first().waitFor({ timeout: 90_000 }),
      refused.first().waitFor({ timeout: 90_000 }).then(async () => { throw new Error(`could not be read: ${await refused.first().innerText()}`); }),
    ]);
    row.read = ((Date.now() - start) / 1000).toFixed(1);
    row.preview = (await page.locator("form [aria-live]").innerText()).replace(/\s+/g, " ").slice(0, 90);
    if (mode) await page.getByRole("button", { name: mode, exact: true }).click();
    for (const [label, value] of [["Format", format], ["Quality", quality]]) if (value) {
      await page.getByRole("combobox", { name: label, exact: true }).click();
      await page.getByRole("option", { name: new RegExp("^" + value) }).first().click();
    }
    await device.screenshot({ path: join(out, `${name.replace(/\W+/g, "-")}.png`) });
    const pressed = Date.now();
    await submit.click();
    const failed = page.locator("main li .text-error");
    let saved;
    for (;;) {
      saved = adb("logcat", "-d", "-s", "drop:I").match(/saved (.+) to (content:\S+)/);
      if (saved) break;
      if (await failed.count()) throw new Error(`failed: ${await failed.first().innerText()}`);
      if (Date.now() - pressed > 240_000) throw new Error("took longer than 4 minutes");
      await wait(500);
    }
    row.saved = ((Date.now() - pressed) / 1000).toFixed(1);
    const file = join(out, saved[1].replace(/[\\/:*?"<>|]/g, "_"));
    writeFileSync(file, execFileSync("adb", ["exec-out", "content", "read", "--uri", saved[2]], { maxBuffer: 1 << 30 }));
    const about = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_streams", "-show_format", file]));
    let plays = "plays to the end";
    try { execFileSync("ffmpeg", ["-v", "error", "-xerror", "-i", file, "-f", "null", "-"], { stdio: "pipe" }); } catch (e) { plays = `DAMAGED ${String(e.stderr).slice(0, 160)}`; }
    row.file = saved[1];
    row.result = `${about.streams.map((s) => s.codec_name + (s.width ? ` ${s.width}x${s.height}` : s.sample_rate ? ` ${s.sample_rate} Hz` : "")).join(" + ")}, ${Number(about.format.duration ?? 0).toFixed(1)} s, ${(about.format.size / 1e6).toFixed(2)} MB, ${plays}`;
  } catch (problem) {
    row.result = `NO: ${String(problem.message).split("\n")[0].slice(0, 260)}`;
    await device.screenshot({ path: join(out, `${name.replace(/\W+/g, "-")}-problem.png`) }).catch(() => undefined);
  }
  table.push(row);
  console.log(`${row.result.startsWith("NO") ? "NO " : "OK "} ${name} | read ${row.read ?? "-"} s, saved ${row.saved ?? "-"} s | ${row.file ?? ""} | ${row.result} | ${row.preview ?? ""}`);
}
writeFileSync(join(out, "results.json"), JSON.stringify(table, null, 1));
console.log(adb("shell", "ls", "-la", "/sdcard/Download/"));
await device.close();
process.exit(table.every((r) => !r.result.startsWith("NO")) ? 0 : 1);
