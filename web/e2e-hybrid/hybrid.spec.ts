import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { decodes, file, probe } from "../e2e-site/fixtures";

/* Files stay in the page. Links that a page may not read go to the server by themselves, and come back as a file. */

// Sintel, (c) Blender Foundation, durian.blender.org, CC BY 3.0. Its site does not let web pages read it, so only the server can.
const SMALL = "https://download.blender.org/durian/trailer/sintel_trailer-480p.mp4";
const LARGE = "https://download.blender.org/durian/trailer/sintel_trailer-1080p.mp4";

const mode = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const button = (page: Page) => page.locator("form button[type=submit]");
const pick = async (page: Page, name: string, option: string) => { await page.getByRole("combobox", { name, exact: true }).click(); await page.getByRole("option", { name: new RegExp(`^${option}`) }).first().click(); };
const read = async (page: Page, link: string) => { await page.goto("./"); await page.locator("textarea").fill(link); await expect(page.locator("form .meta").first()).toBeVisible({ timeout: 60_000 }); };
/** What the page sends to the server, apart from reading. */
const watch = (page: Page) => { const sent: string[] = []; page.on("request", (request) => { const { pathname } = new URL(request.url()); if (pathname.startsWith("/api/") && request.method() !== "GET") sent.push(`${request.method()} ${pathname}`); }); return sent; };
const save = async (page: Page, press = () => button(page).click()) => {
  const saved = page.waitForEvent("download", { timeout: 75_000 });
  saved.catch(() => undefined);
  await press();
  const failed = page.locator("li .text-error").first();
  const download = await Promise.race([saved, failed.waitFor({ timeout: 80_000 }).then(async () => { throw new Error(await failed.innerText()); })]);
  const path = await download.path(), name = download.suggestedFilename();
  if (process.env.DROP_KEEP) { mkdirSync(process.env.DROP_KEEP, { recursive: true }); copyFileSync(path, join(process.env.DROP_KEEP, `${test.info().project.name} - ${name}`)); }
  expect(decodes(path)).toBe("");
  const { streams, format } = probe(path);
  return { name, seconds: Number(format.duration), codecs: streams.filter((s) => !s.disposition.attached_pic).map((s) => s.codec_name), height: streams.find((s) => s.codec_type === "video" && !s.disposition.attached_pic)?.height };
};

test("a file from the device never goes to the server", async ({ page }) => {
  const sent = watch(page);
  await page.goto("./");
  await page.getByLabel("File to convert").setInputFiles(file("clip.mp4"));
  await mode(page, "Audio").click();
  expect(await save(page)).toMatchObject({ name: "clip.mp3", codecs: ["mp3"] });
  expect(sent).toEqual([]);
});

test("a link goes to the server by itself and comes back as MP4, then as MP3", async ({ page }) => {
  const sent = watch(page);
  await read(page, SMALL);
  expect(sent).toEqual(["POST /api/probe"]);
  await expect(page.getByText("DROP on your computer")).toHaveCount(0);
  const video = await save(page);
  expect(video).toMatchObject({ name: expect.stringMatching(/^sintel_trailer-480p.*\.mp4$/), codecs: ["h264", "aac"], height: 480 });
  expect(video.seconds).toBeCloseTo(52, 0);
  await page.locator("textarea").fill(SMALL);
  await mode(page, "Audio").click();
  await pick(page, "Format", "MP3");
  await pick(page, "Quality", "192");
  const audio = await save(page);
  expect(audio).toMatchObject({ name: expect.stringMatching(/\.mp3$/), codecs: ["mp3"] });
  expect(audio.seconds).toBeCloseTo(52, 0);
  expect(sent.filter((request) => request === "POST /api/jobs")).toHaveLength(2);
  expect(sent.some((request) => request.includes("uploads"))).toBe(false);
});

test("progress moves, cancel stops it, retry finishes it", async ({ page }) => {
  await read(page, LARGE);
  await mode(page, "Video").click();
  await pick(page, "Format", "WEBM"); // has to be encoded, so there is time to look
  await pick(page, "Quality", "Up to 480p");
  await button(page).click();
  const row = page.locator("li").filter({ hasText: "sintel_trailer-1080p" }).first();
  const bar = row.getByRole("progressbar");
  const percent = async () => Number(await bar.getAttribute("aria-valuenow", { timeout: 1000 }).catch(() => 0));
  await expect.poll(percent, { timeout: 60_000 }).toBeGreaterThan(0);
  const first = await percent();
  await expect.poll(percent, { timeout: 30_000 }).not.toBe(first);
  await row.getByRole("button", { name: /^Cancel/ }).click();
  await expect(row.getByText("Cancelled")).toBeVisible();
  await expect.poll(async () => (await page.evaluate(() => fetch("/api/jobs").then((r) => r.json()))).jobs[0].status, { timeout: 15_000 }).toBe("cancelled");
  await row.getByRole("button", { name: /^Retry/ }).click();
  await expect.poll(percent, { timeout: 60_000 }).toBeGreaterThan(0);
  await row.getByRole("button", { name: /^Cancel/ }).click();
  await expect(row.getByText("Cancelled")).toBeVisible();
});

test("files and links share the queue, which survives a reload and a deleted cookie", async ({ page, context }) => {
  await read(page, SMALL);
  await save(page);
  await page.getByLabel("File to convert").setInputFiles(file("clip.mp4"));
  await mode(page, "Audio").click();
  await save(page);
  const rows = page.locator("section[aria-labelledby=queue-title] > ul > li");
  await expect(rows).toHaveCount(2);
  await page.reload();
  await expect(rows).toHaveCount(1); // the server's, because a file lives in the tab
  const again = await save(page, () => rows.first().getByRole("link", { name: /^Save/ }).click());
  expect(again.codecs).toEqual(["h264", "aac"]);
  await context.clearCookies();
  await page.locator("textarea").fill(SMALL);
  await expect(page.locator("form .meta").first()).toBeVisible({ timeout: 30_000 });
  expect((await save(page)).codecs).toEqual(["mp3"]); // the page still knows that sound was wanted last
});

test("several links at once", async ({ page }) => {
  await page.goto("./");
  await page.locator("textarea").fill(`${SMALL}\n${SMALL.replace("480p", "720p")}`);
  await button(page).click();
  await expect(page.getByRole("link", { name: /^Save .*\.mp4$/ })).toHaveCount(2, { timeout: 70_000 });
});

test("a link that cannot work says why", async ({ page }) => {
  await page.goto("./");
  await page.locator("textarea").fill("http://169.254.169.254/latest/meta-data/");
  await expect(page.locator("form")).toContainText(/private|not allowed|local network/i, { timeout: 20_000 });
});
