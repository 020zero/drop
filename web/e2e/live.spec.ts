import { expect, test, type Page } from "@playwright/test";
import { probe } from "./fixtures";

/** Real links on real sites, by people who publish them for reuse. Needs the internet, so it only runs with DROP_LIVE=1. */
test.skip(!process.env.DROP_LIVE, "set DROP_LIVE=1");
test.describe.configure({ timeout: 100_000 });
const BUNNY = "https://www.youtube.com/watch?v=aqz-KE-bpKQ"; // Big Buck Bunny, Creative Commons

const mode = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const pick = async (page: Page, name: string, option: string) => { await page.getByRole("combobox", { name, exact: true }).click(); await page.getByRole("option", { name: new RegExp(`^${option}`) }).first().click(); };
const read = async (page: Page, link: string) => { await page.goto("/"); await page.locator("textarea").fill(link); await expect(page.locator("form .meta").first()).toBeVisible({ timeout: 60_000 }); };
const save = async (page: Page) => {
  const saved = page.waitForEvent("download", { timeout: 80_000 });
  await page.locator("form button[type=submit]").click();
  const download = await saved;
  return { name: download.suggestedFilename(), ...probe(await download.path()) };
};
const trim = async (page: Page, end: string) => { await page.getByRole("button", { name: "More options" }).click(); await page.getByLabel("End time").fill(end); };

test("YouTube video, limited to 360p and trimmed", async ({ page }) => {
  await read(page, BUNNY);
  await pick(page, "Quality", "360p");
  await trim(page, "0:08");
  const { streams, format } = await save(page);
  expect(streams.find((s) => s.codec_type === "video")).toMatchObject({ height: 360 });
  expect(streams.some((s) => s.codec_type === "audio")).toBe(true);
  expect(Number(format.duration)).toBeCloseTo(8, 0);
});

test("YouTube audio as MP3 and as FLAC", async ({ page }) => {
  for (const format of ["MP3", "FLAC"]) {
    await read(page, BUNNY);
    await mode(page, "Audio").click();
    if (format === "FLAC") await pick(page, "Format", "FLAC");
    await trim(page, "0:08");
    const { streams } = await save(page);
    expect(streams.filter((s) => !s.disposition.attached_pic).map((s) => s.codec_name)).toEqual([format.toLowerCase()]);
  }
});

test("YouTube thumbnail as published, and a frame of the video", async ({ page }) => {
  await read(page, BUNNY);
  await mode(page, "Image").click();
  const thumbnail = await save(page);
  expect(thumbnail.name).toMatch(/thumbnail\.(jpg|webp)$/);
  expect(thumbnail.streams[0].width).toBeGreaterThanOrEqual(1000);
  await read(page, "https://www.youtube.com/watch?v=jNQXAC9IVRw");
  await mode(page, "Image").click();
  await page.getByText("Video frame").click();
  await page.getByLabel("Frame time").fill("5");
  await pick(page, "Format", "JPG");
  const frame = await save(page);
  expect(frame.name).toContain("at 5s.jpg");
  expect(frame.streams[0].codec_name).toBe("mjpeg");
});

for (const [name, link] of [["YouTube Short", "https://www.youtube.com/shorts/tPEE9ZwTmy0"], ["Instagram Reel", "https://www.instagram.com/reel/Chunk8-jurw"], ["Facebook Reel", "https://www.facebook.com/reel/1195289147628387"]]) {
  test(`${name} as video, and as audio when it has any`, async ({ page }) => {
    await read(page, link);
    const video = await save(page);
    expect(video.streams.map((s) => s.codec_type)).toContain("video");
    await read(page, link);
    if (!video.streams.some((s) => s.codec_type === "audio")) return expect(mode(page, "Audio")).toBeDisabled();
    await mode(page, "Audio").click();
    const audio = await save(page);
    expect(audio.streams.filter((s) => !s.disposition.attached_pic).map((s) => s.codec_name)).toEqual(["mp3"]);
  });
}

test("SoundCloud track", async ({ page }) => {
  await read(page, "https://soundcloud.com/ethmusic/lostin-powers-she-so-heavy");
  await expect(mode(page, "Audio")).toHaveAttribute("aria-pressed", "true");
  await expect(mode(page, "Video")).toBeDisabled();
  await trim(page, "0:05");
  expect((await save(page)).streams[0].codec_name).toBe("mp3");
});

test("Instagram carousel, then one picture of it", async ({ page }) => {
  await read(page, "https://www.instagram.com/p/Dg-5U5olx-D");
  const saved = page.waitForEvent("download", { timeout: 80_000 });
  await page.locator("form button[type=submit]").click();
  expect((await saved).suggestedFilename()).toMatch(/\.zip$/);
  await read(page, "https://www.instagram.com/p/Dg-5U5olx-D");
  await page.getByRole("button", { name: "Select none" }).click();
  await page.locator("form li label").first().click();
  await expect(page.locator("form button[type=submit]")).toHaveText("Download image");
  expect((await save(page)).streams[0].codec_name).toMatch(/mjpeg|webp|png/);
});

test("playlist", async ({ page }) => {
  await page.goto("/");
  await page.locator("textarea").fill("https://www.youtube.com/playlist?list=PLzH6n4zXuckpfMu_4Ff8E7Z1behQks5ba");
  await expect(page.getByText(/\d+ of \d+ selected/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel("Choose the best type for each item")).toBeChecked();
  await mode(page, "Audio").click();
  await expect(page.locator("form button[type=submit]")).toHaveText(/Download \d+ audio files/);
});

test("a private story is refused with a reason", async ({ page }) => {
  await page.goto("/");
  await page.locator("textarea").fill("https://www.instagram.com/stories/nasa/3000000000000000000/");
  await expect(page.getByRole("alert").filter({ hasText: /stor|sign|log/i })).toBeVisible({ timeout: 60_000 });
});
