/*
 * Shares real links to the app on a connected phone or emulator, saves them through the interface, and then
 * looks at the files that arrived in the Downloads folder: node android/test/links.mjs <folder for results> [part of a name]
 * YouTube turns away machines in data centres, and DROP does not get around that. On those (CI is set) it is not counted.
 */
import { readFileSync } from "node:fs";
import { again, choose, close, inspect, pasted, quiet, saved, seconds, share, shell, shot, start } from "./phone.mjs";

const only = (process.argv[3] ?? "").toLowerCase();
const LINKS = JSON.parse(readFileSync(new URL("./links.json", import.meta.url))).filter((l) => l.name.toLowerCase().includes(only));
let page = await start();
shot("start");
let bad = 0;
for (const { name, link, ...how } of LINKS) {
  try {
    quiet(name);
    const shared = Date.now();
    shell(share(link));
    await pasted(page, link);
    const read = seconds(shared);
    const about = (await page.locator("form [aria-live]").innerText()).replace(/\s+/g, " ").slice(0, 70);
    await choose(page, how);
    shot(name);
    const pressed = Date.now();
    await page.locator("form button[type=submit]").click();
    const file = await saved(page);
    console.log(`OK  ${name} | read ${read} s, saved ${seconds(pressed)} s | ${file.name} | ${inspect(file)} | ${about}`);
  } catch (problem) {
    const refused = process.env.CI && name.startsWith("YouTube") && /could not be read/.test(problem.message);
    if (!refused) bad += 1;
    console.log(`${refused ? "--" : "NO"}  ${name} | ${String(problem.message).split("\n")[0].slice(0, 260)}`);
    shot(`${name}-problem`);
    page = await again(page);
  }
}
console.log(shell("ls -la /sdcard/Download/"));
await close();
process.exit(bad ? 1 : 0);
