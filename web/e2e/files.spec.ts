import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { file, probe } from "./fixtures";

/** The whole way: a real file goes in through the page, real FFmpeg work happens, and the saved file is inspected. */
const mode = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const pick = async (page: Page, name: string, option: string) => {
  const box = page.getByRole("combobox", { name, exact: true });
  if ((await box.innerText()) === option) return;
  await box.click();
  await page.getByRole("option", { name: new RegExp(`^${option.replace(".", "\\.")}`) }).first().click();
};
const add = async (page: Page, ...names: string[]) => {
  await page.goto("/");
  await page.getByLabel("File to convert").setInputFiles(names.map(file));
  await expect(page.locator("form button[type=submit]")).toBeVisible({ timeout: 20_000 });
};
/** Presses the button and returns the file the browser saved. */
const save = async (page: Page) => {
  const saved = page.waitForEvent("download", { timeout: 35_000 });
  await page.locator("form button[type=submit]").click();
  const download = await saved;
  return { name: download.suggestedFilename(), path: await download.path() };
};
const more = (page: Page) => page.getByRole("button", { name: "More options" }).click();
const kinds = (path: string) => probe(path).streams.filter((s) => !s.disposition.attached_pic).map((s) => s.codec_type).sort();

for (const [format, video, audio] of [["MP4", "h264", "aac"], ["MKV", "h264", "aac"], ["WEBM", "vp9", "opus"], ["MOV", "h264", "aac"]]) {
  test(`video as ${format}, limited to 480p`, async ({ page }) => {
    await add(page, "clip.mp4");
    await pick(page, "Format", format);
    await pick(page, "Quality", "480p");
    const { name, path } = await save(page);
    expect(name).toMatch(new RegExp(`\\.${format.toLowerCase()}$`));
    const { streams } = probe(path);
    expect(streams.find((s) => s.codec_type === "video")).toMatchObject({ codec_name: video, height: 480 });
    expect(streams.find((s) => s.codec_type === "audio")).toMatchObject({ codec_name: audio });
  });
}

for (const [format, codec, quality] of [["MP3", "mp3", "256 kbps"], ["M4A", "aac", "192 kbps"], ["AAC", "aac", "128 kbps"], ["OPUS", "opus", "96 kbps"], ["FLAC", "flac", "16-bit"], ["WAV", "pcm_s24le", "24-bit"], ["Original audio", "aac", "Original quality"]]) {
  test(`audio as ${format} holds nothing but sound`, async ({ page }) => {
    await add(page, "clip.mp4");
    await mode(page, "Audio").click();
    await pick(page, "Format", format);
    await pick(page, "Quality", quality);
    const { path } = await save(page);
    expect(kinds(path)).toEqual(["audio"]);
    const [stream] = probe(path).streams.filter((s) => s.codec_type === "audio");
    expect(stream.codec_name).toBe(codec);
    if (format === "MP3") expect(Number(stream.bit_rate)).toBe(256_000);
  });
}

for (const [format, codec] of [["JPG", "mjpeg"], ["PNG", "png"], ["WEBP", "webp"]]) {
  test(`picture as ${format}, resized`, async ({ page }) => {
    await add(page, "photo.png");
    await expect(mode(page, "Image")).toHaveAttribute("aria-pressed", "true");
    await pick(page, "Format", format);
    await more(page);
    await page.getByLabel("Width in pixels").fill("600");
    const { path } = await save(page);
    expect(probe(path).streams[0]).toMatchObject({ codec_name: codec, width: 600, height: 400 });
    const head = readFileSync(path).subarray(0, 12);
    expect({ JPG: head[0] === 0xff && head[1] === 0xd8, PNG: head.toString("latin1", 1, 4) === "PNG", WEBP: head.toString("latin1", 8, 12) === "WEBP" }[format]).toBe(true);
  });
}

test("a frame of a video, at the time that was typed", async ({ page }) => {
  await add(page, "clip.mp4");
  await mode(page, "Image").click();
  await page.getByLabel("Frame time").fill("0:03");
  const { name, path } = await save(page);
  expect(name).toContain("at 3s.png");
  expect(probe(path).streams).toMatchObject([{ codec_name: "png", width: 1280 }]);
});

test("a trimmed, compressed video in another codec", async ({ page }) => {
  await add(page, "clip.mp4");
  await more(page);
  await page.getByLabel("Start time").fill("1");
  await page.getByLabel("End time").fill("3");
  await pick(page, "Video codec", "H.265");
  await pick(page, "Compression", "Strong");
  const { path } = await save(page);
  const { streams, format } = probe(path);
  expect(streams[0].codec_name).toBe("hevc");
  expect(Number(format.duration)).toBeCloseTo(2, 0);
  expect(Number(format.size)).toBeLessThan(readFileSync(file("clip.mp4")).length / 3);
});

test("sound settings end up in the file", async ({ page }) => {
  await add(page, "song.mp3");
  await expect(mode(page, "Video")).toBeDisabled();
  await more(page);
  await page.getByLabel("Even out the volume").check();
  await pick(page, "Sample rate", "44.1 kHz");
  await pick(page, "Channels", "Stereo");
  await page.getByLabel("End time").fill("2");
  const { path } = await save(page);
  expect(probe(path).streams[0]).toMatchObject({ codec_name: "mp3", sample_rate: "44100", channels: 2 });
  expect(Number(probe(path).format.duration)).toBeCloseTo(2, 0);
});

test("a silent video has no audio to offer, and a GIF stays a GIF or becomes a video", async ({ page }) => {
  await add(page, "silent.mp4");
  await expect(mode(page, "Audio")).toBeDisabled();
  await add(page, "loop.gif");
  await expect(page.getByRole("combobox", { name: "Format" })).toHaveText("GIF");
  await pick(page, "Format", "MP4");
  expect(probe((await save(page)).path).streams[0].codec_name).toBe("h264");
});

test("several files at once, and the page stays quick while they are converted", async ({ page }) => {
  await add(page, "clip.mp4", "silent.mp4", "photo.png");
  await expect(page.locator("form button[type=submit]")).toHaveText("Convert 3 items");
  await mode(page, "Video").click();
  await expect(page.locator("form button[type=submit]")).toHaveText("Convert 2 files");
  await pick(page, "Format", "WEBM");
  await page.locator("form button[type=submit]").click();
  const rows = page.locator("section[aria-labelledby=queue-title] li");
  await expect(rows).toHaveCount(2);
  await page.getByLabel("File to convert").setInputFiles([file("clip.mp4")]);
  await expect(mode(page, "Audio")).toBeVisible();
  const slowest = await page.evaluate(async () => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>("[aria-label='Save as'] button")];
    let worst = 0;
    for (let i = 0; i < 12; i += 1) {
      const t = performance.now();
      buttons[i % 3].click();
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
      worst = Math.max(worst, performance.now() - t);
    }
    return worst;
  });
  expect(slowest).toBeLessThan(100);
  await expect(page.getByText("2 finished")).toBeVisible({ timeout: 35_000 });
});

test("cancel, retry, history and delete", async ({ page }) => {
  await add(page, "clip.mp4");
  await more(page);
  await pick(page, "Video codec", "AV1"); // slow enough to be stopped
  await page.locator("form button[type=submit]").click();
  const row = page.locator("section[aria-labelledby=queue-title] li");
  await page.getByRole("button", { name: /^Cancel/ }).click();
  await expect(row).toContainText("Cancelled", { timeout: 500 });
  await page.waitForTimeout(1500);
  await expect(row).toContainText("Cancelled");
  await page.getByRole("button", { name: /^Retry/ }).click();
  await expect(row).not.toContainText("Cancelled", { timeout: 500 });
  await page.getByRole("button", { name: /^Cancel/ }).click();
  await expect(row).toContainText("Cancelled");
  await page.waitForTimeout(1000);
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
  const past = page.locator("main li").filter({ hasText: "clip" });
  await expect(past).toHaveCount(1);
  await page.getByRole("button", { name: /^Delete clip/ }).click();
  await expect(past).toHaveCount(0, { timeout: 500 });
});

test("quick clicks reach the server in order, and a new download never shows up twice", async ({ page }) => {
  const seen: string[] = [];
  await page.route(/\/api\/jobs(\/[^/]+\/(retry|cancel))?$/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const kind = route.request().url().split("/").pop()!;
    const answer = await route.fetch();
    if (kind !== "cancel") await new Promise((r) => setTimeout(r, 1200)); // the stream is faster than this answer
    seen.push(kind);
    await route.fulfill({ response: answer });
  });
  await add(page, "clip.mp4");
  await more(page);
  await pick(page, "Video codec", "AV1");
  await page.locator("form button[type=submit]").click();
  const row = page.locator("section[aria-labelledby=queue-title] li");
  for (let i = 0; i < 10; i += 1) { expect(await row.count()).toBe(1); await page.waitForTimeout(100); }
  await page.getByRole("button", { name: /^Cancel/ }).click();
  await page.waitForTimeout(1500); // until the server has stopped it
  await page.getByRole("button", { name: /^Retry/ }).click();
  await page.getByRole("button", { name: /^Cancel/ }).click(); // while the server still thinks about Retry
  await expect(row).toContainText("Cancelled", { timeout: 500 });
  await expect.poll(() => seen).toEqual(["jobs", "cancel", "retry", "cancel"]);
  await page.waitForTimeout(1500);
  await expect(row).toContainText("Cancelled");
  const { jobs } = await (await page.request.get("/api/jobs")).json();
  expect(jobs.map((job: { status: string }) => job.status)).toEqual(["cancelled"]);
});

test("a deleted download does not come back when the server is slow to delete it", async ({ page }) => {
  await add(page, "photo.png");
  await save(page);
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
  const past = page.locator("main li").filter({ hasText: "photo" });
  await expect(past).toHaveCount(1);
  await page.route(/\/api\/jobs\/[^/]+$/, async (route) => { await new Promise((r) => setTimeout(r, 1000)); await route.continue(); });
  await page.getByRole("button", { name: /^Delete photo/ }).click();
  for (let i = 0; i < 20; i += 1) { expect(await past.count()).toBe(0); await page.waitForTimeout(100); }
  await page.reload();
  await expect(page.getByText("Finished downloads will be listed here.")).toBeVisible();
});
