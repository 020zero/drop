import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { decodes, probe } from "../e2e-site/fixtures";

/*
 * Whether a platform hands out its media to this server today. That depends on the platform and on where the server stands, not only on DROP.
 * The media is Creative Commons or NASA's own. The platforms' terms are a separate question: docs/PLATFORMS.md. Only with DROP_LIVE=1.
 */
test.skip(!process.env.DROP_LIVE, "set DROP_LIVE=1");
const LINKS = [
  ["YouTube video", "https://www.youtube.com/watch?v=aqz-KE-bpKQ"], // Big Buck Bunny, (c) Blender Foundation, CC BY
  ["YouTube Short", "https://www.youtube.com/shorts/MT8tg5b3b8E"], // NASA, filmed by an astronaut
  ["Instagram Reel", process.env.DROP_REEL ?? "https://www.instagram.com/reel/DhDcixoBYKn/"], // NASA's Hubble Space Telescope
];

for (const [name, link] of LINKS) for (const [mode, codecs] of [["Video", ["h264", "aac"]], ["Audio", ["mp3"]]] as const) {
  test(`${name}: ${mode === "Video" ? "MP4" : "MP3"}`, async ({ page }) => {
    await page.goto("./");
    await page.locator("textarea").fill(link);
    const said = page.locator("form [role=alert]");
    await expect(page.locator("form .meta").first().or(said)).toBeVisible({ timeout: 60_000 });
    if (await said.isVisible()) throw new Error(`The page says: ${await said.innerText()}`);
    await page.getByRole("button", { name: mode, exact: true }).click();
    if (mode === "Video") { await page.getByRole("combobox", { name: "Quality" }).click(); await page.getByRole("option").nth(-1).click(); } // the smallest is enough
    const saved = page.waitForEvent("download", { timeout: 80_000 });
    saved.catch(() => undefined);
    await page.locator("form button[type=submit]").click();
    const failed = page.locator("li .text-error").first();
    const download = await Promise.race([saved, failed.waitFor({ timeout: 85_000 }).then(async () => { throw new Error(`The queue says: ${await failed.innerText()}`); })]);
    const path = await download.path();
    if (process.env.DROP_KEEP) { mkdirSync(process.env.DROP_KEEP, { recursive: true }); copyFileSync(path, join(process.env.DROP_KEEP, download.suggestedFilename())); }
    expect(decodes(path)).toBe("");
    expect(probe(path).streams.filter((s) => !s.disposition.attached_pic).map((s) => s.codec_name)).toEqual(codecs);
  });
}
