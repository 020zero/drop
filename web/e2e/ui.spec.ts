import { expect, test, type Page } from "@playwright/test";

/** The interface on its own: the server's answers are fixed here, and what the page would send is captured. */
const VIDEO = {
  probe_id: "a".repeat(32), url: "https://www.youtube.com/watch?v=one", kind: "video", title: "First video", uploader: "Someone", site: "YouTube", duration: 120, thumbnail: true,
  qualities: [1080, 720, 480].map((height) => ({ height, fps: 30, codecs: ["h264"], size: null })), audio: { bitrate: 129, codec: "aac", size: null }, image: null,
  subtitles: [{ lang: "en", name: "English", auto: false }],
};
const SILENT = { ...VIDEO, probe_id: "b".repeat(32), title: "Second video", audio: null, subtitles: [], qualities: [{ height: 360, fps: 30, codecs: ["h264"], size: null }] };
const PHOTO = { ...VIDEO, probe_id: "c".repeat(32), kind: "image", title: "A photo", duration: null, qualities: [], audio: null, subtitles: [], image: { width: 1200, height: 800, format: "png", size: 90000 } };
const SONG = { ...VIDEO, probe_id: "d".repeat(32), kind: "audio", title: "A song", qualities: [], subtitles: [], thumbnail: false };
const entry = (pick: number, kind: string) => ({ pick, kind, title: `Item ${pick}`, thumbnail: false, url: null, item: null, width: 1, height: 1, duration: kind === "video" ? 5 : null });
const MIXED = { ...VIDEO, probe_id: "e".repeat(32), kind: "post", title: "A post", duration: null, subtitles: [], entries: [entry(1, "image"), entry(2, "video"), entry(3, "image")], total: 3 };
const ALL: Record<string, object> = { one: VIDEO, silent: SILENT, photo: PHOTO, song: SONG, mixed: MIXED };

interface Sent { items: { picks?: number[] }[]; options: Record<string, unknown> }

async function open(page: Page, { delay = 0 } = {}) {
  const sent: Sent[] = [];
  const api: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/") && !r.url().includes("/events") && !r.url().endsWith("/thumbnail")) api.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  await page.route("**/api/probe", async (route) => {
    await new Promise((r) => setTimeout(r, delay));
    const key = new URL(route.request().postDataJSON().url).searchParams.get("v")!;
    await route.fulfill({ json: ALL[key] }).catch(() => undefined);
  });
  await page.route("**/api/probes/**", (route) => route.fulfill({ status: 404, body: "" }));
  await page.route("**/api/jobs", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 201, json: { jobs: [] } });
  });
  await page.goto("/");
  return { sent, api };
}
const link = (key: string) => `https://www.youtube.com/watch?v=${key}`;
const paste = (page: Page, key: string) => page.locator("textarea").fill(link(key));
const mode = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const box = (page: Page, name: string) => page.getByRole("combobox", { name, exact: true });
const options = async (page: Page, name: string) => {
  await box(page, name).click();
  const list = await page.getByRole("option").allInnerTexts();
  await page.keyboard.press("Escape");
  return list.map((t) => t.split("\n")[0]);
};
const pick = async (page: Page, name: string, option: string) => { await box(page, name).click(); await page.getByRole("option", { name: new RegExp(`^${option.replace(".", "\\.")}`) }).first().click(); };

test("each category starts from its own format, quality and button", async ({ page }) => {
  const { sent } = await open(page);
  await paste(page, "one");
  await expect(page.getByText("First video")).toBeVisible();
  await expect(mode(page, "Video")).toHaveAttribute("aria-pressed", "true");
  const expectState = async (format: string, quality: string, button: string) => {
    await expect(box(page, "Format")).toHaveText(format);
    await expect(box(page, "Quality")).toHaveText(quality);
    await expect(page.locator("form button[type=submit]")).toHaveText(button);
  };
  await expectState("MP4", "Best available", "Download video");
  await mode(page, "Audio").click();
  await expectState("MP3", "Best available", "Download audio");
  await mode(page, "Video").click();
  await expectState("MP4", "Best available", "Download video");
  await mode(page, "Image").click();
  await expectState("Original", "Original quality", "Download image");
  await pick(page, "Format", "JPG");
  await pick(page, "Quality", "Compressed");
  await mode(page, "Audio").click();
  await expectState("MP3", "Best available", "Download audio");
  await page.locator("form button[type=submit]").click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].options).toEqual({ mode: "audio", container: "mp3", audio_bitrate: null, embed_metadata: true, embed_cover: true, thumbnail: false, normalize: false, sample_rate: null, channels: null });
});

test("menus only hold what belongs to the category and the format", async ({ page }) => {
  await open(page);
  await paste(page, "one");
  await expect(page.getByText("First video")).toBeVisible();
  expect(await options(page, "Format")).toEqual(["MP4", "MKV", "WEBM", "MOV"]);
  expect(await options(page, "Quality")).toEqual(["Best available", "1080p", "720p", "480p"]);
  await mode(page, "Audio").click();
  expect(await options(page, "Format")).toEqual(["MP3", "M4A", "AAC", "OPUS", "FLAC", "WAV", "Original audio"]);
  expect(await options(page, "Quality")).toEqual(["Best available", "320 kbps", "256 kbps", "192 kbps", "128 kbps", "96 kbps"]);
  await pick(page, "Quality", "320 kbps");
  await pick(page, "Format", "M4A");
  await expect(box(page, "Quality")).toHaveText("320 kbps");
  await pick(page, "Format", "OPUS");
  await expect(box(page, "Quality")).toHaveText("Best available");
  expect(await options(page, "Quality")).not.toContain("320 kbps");
  await pick(page, "Format", "FLAC");
  expect(await options(page, "Quality")).toEqual(["Same as source", "16-bit", "24-bit"]);
  await pick(page, "Format", "Original audio");
  await expect(box(page, "Quality")).toHaveText("Original quality");
  await mode(page, "Image").click();
  expect(await options(page, "Format")).toEqual(["Original", "JPG", "PNG", "WEBP"]);
  await pick(page, "Format", "PNG");
  await expect(box(page, "Quality")).toHaveText("Lossless");
  await pick(page, "Format", "WEBP");
  expect(await options(page, "Quality")).toEqual(["Original quality", "High quality", "Balanced", "Compressed", "Custom"]);
});

test("choosing things never asks the server", async ({ page }) => {
  const { api } = await open(page);
  await paste(page, "one");
  await expect(page.getByText("First video")).toBeVisible();
  await page.waitForTimeout(500);
  const before = api.length;
  for (const name of ["Audio", "Image", "Video", "Audio"]) await mode(page, name).click();
  await pick(page, "Format", "FLAC");
  await pick(page, "Quality", "16-bit");
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByLabel("Even out the volume").check();
  await page.getByRole("button", { name: "Fewer options" }).click();
  expect(api.slice(before)).toEqual([]);
  // The same link again is remembered, a new one is read.
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await paste(page, "one");
  await expect(page.getByText("First video")).toBeVisible();
  expect(api.slice(before)).toEqual([]);
  await paste(page, "silent");
  await expect(page.getByText("Second video")).toBeVisible();
  expect(api.slice(before)).toEqual(["POST /api/probe"]);
});

test("advanced settings follow the category, reach the server, and are dropped when they stop applying", async ({ page }) => {
  const { sent } = await open(page);
  const send = async () => { const n = sent.length; await page.locator("form button[type=submit]").click(); await expect.poll(() => sent.length).toBe(n + 1); return sent[n].options; };
  await paste(page, "one");
  await page.getByRole("button", { name: "More options" }).click();
  for (const label of ["Trim", "Video codec", "Compression", "Subtitles", "Extras"]) await expect(page.getByRole("group", { name: label, exact: true })).toBeVisible();
  await page.getByLabel("Start time").fill("0:10");
  await page.getByLabel("End time").fill("0:40");
  await pick(page, "Video codec", "H.265");
  await pick(page, "Compression", "Target size");
  await page.getByLabel("Target size in megabytes").fill("12");
  await page.getByLabel("English").check();
  await page.getByLabel("Put inside the video file").check();
  await page.getByLabel("Keep the title").uncheck();
  await page.getByLabel("Save the thumbnail").check();
  await pick(page, "Quality", "720p");
  expect(await send()).toEqual({
    mode: "video", container: "mp4", height: 720, video_codec: "h265", audio_bitrate: null, compression: "target", target_mb: 12, trim_start: 10, trim_end: 40, precise_trim: true,
    subtitles: ["en"], subtitle_format: "srt", embed_subtitles: true, embed_metadata: false, thumbnail: true,
  });

  await paste(page, "one");
  await page.getByRole("button", { name: "More options" }).click();
  await pick(page, "Video codec", "AV1");
  await pick(page, "Format", "MOV");
  await expect(box(page, "Video codec")).toHaveText("Keep original");
  await page.getByLabel("Start time").fill("5");
  await mode(page, "Audio").click();
  await expect(page.getByRole("group", { name: "Video codec" })).toHaveCount(0);
  await expect(page.getByLabel("Start time")).toHaveValue("5");
  await page.getByLabel("Even out the volume").check();
  await pick(page, "Sample rate", "44.1 kHz");
  await pick(page, "Channels", "Mono");
  await page.getByLabel("Put the cover art").uncheck();
  await pick(page, "Format", "OPUS");
  await expect(box(page, "Sample rate")).toHaveCount(0);
  expect(await send()).toMatchObject({ mode: "audio", container: "opus", trim_start: 5, trim_end: null, normalize: true, channels: 1 });
  expect(Object.keys(sent[1].options)).not.toContain("sample_rate");
  expect(Object.keys(sent[1].options)).not.toContain("embed_cover");

  await paste(page, "one");
  await mode(page, "Image").click();
  await page.getByText("Video frame").click();
  await page.getByLabel("Frame time").fill("1:05");
  await pick(page, "Format", "WEBP");
  await pick(page, "Quality", "Custom");
  await page.getByLabel("Quality in percent").fill("33");
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByLabel("Width in pixels").fill("640");
  await page.getByLabel("Keep proportions").uncheck();
  await pick(page, "Frame quality", "480p");
  expect(await send()).toEqual({ mode: "image", container: "webp", image_quality: 33, image_width: 640, keep_aspect: false, frame_at: 65, height: 480 });
});

test("impossible settings are explained instead of sent", async ({ page }) => {
  const { sent } = await open(page);
  const refuse = async (text: string) => { await page.locator("form button[type=submit]").click(); await expect(page.getByRole("alert").filter({ hasText: text })).toBeVisible(); };
  await paste(page, "one");
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByLabel("Start time").fill("9:00");
  await refuse("past the end");
  await page.getByLabel("Start time").fill("abc");
  await refuse("Write trim times");
  await mode(page, "Image").click();
  await pick(page, "Format", "JPG");
  await pick(page, "Quality", "Custom");
  await page.getByLabel("Quality in percent").fill("5");
  await refuse("between 10 and 100");
  await pick(page, "Quality", "Balanced");
  await page.getByLabel("Width in pixels").fill("4");
  await refuse("between 16 and 8192");
  expect(sent).toHaveLength(0);
});

test("what the source cannot give is disabled and explained", async ({ page }) => {
  const { sent } = await open(page);
  await paste(page, "silent");
  await expect(mode(page, "Audio")).toBeDisabled();
  await expect(page.getByText("This has no sound.")).toBeVisible();
  expect(await options(page, "Quality")).toEqual(["Best available", "360p"]);
  await paste(page, "photo");
  await expect(page.getByText("A photo")).toBeVisible();
  await expect(mode(page, "Image")).toHaveAttribute("aria-pressed", "true");
  await expect(mode(page, "Video")).toBeDisabled();
  await expect(box(page, "Format")).toHaveText("Original");
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByLabel("Keep camera and location").uncheck();
  await page.locator("form button[type=submit]").click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].options).toEqual({ mode: "image", container: "original", embed_metadata: false });
  await paste(page, "song");
  await expect(mode(page, "Audio")).toHaveAttribute("aria-pressed", "true");
  await expect(mode(page, "Image")).toBeDisabled();
  // A photo must not change what the next video starts with.
  await paste(page, "one");
  await expect(mode(page, "Video")).toHaveAttribute("aria-pressed", "true");
  await expect(box(page, "Format")).toHaveText("MP4");
});

test("a mixed post keeps each item as it is, or gives only one kind", async ({ page }) => {
  const { sent } = await open(page);
  await paste(page, "mixed");
  const submit = page.locator("form button[type=submit]");
  await expect(submit).toHaveText("Download 3 items");
  await mode(page, "Image").click();
  await expect(submit).toHaveText("Download 2 images");
  await submit.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ items: [{ picks: [1, 3] }], options: { mode: "image", container: "original" } });
  await paste(page, "mixed");
  await submit.click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ items: [{ picks: [1, 2, 3] }], options: { mode: "auto" } });
});

test("a new link never shows or sends what belonged to the last one", async ({ page }) => {
  const { sent } = await open(page, { delay: 300 });
  await paste(page, "one");
  await expect(page.getByText("First video")).toBeVisible();
  await pick(page, "Quality", "1080p");
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByLabel("Start time").fill("0:30");
  await page.locator("textarea").fill(link("photo"));
  await expect(page.getByText("First video")).toHaveCount(0);
  await page.locator("textarea").fill(link("silent")); // overtakes the photo while that is still being read
  await expect(page.getByText("Second video")).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByText("A photo")).toHaveCount(0);
  await expect(box(page, "Quality")).toHaveText("360p");
  await page.locator("form button[type=submit]").click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].options).toMatchObject({ mode: "video", height: 360 });
  expect(sent[0].options.trim_start).toBeUndefined();
});

test("pressing Download early starts as soon as the link has been read", async ({ page }) => {
  const { sent } = await open(page, { delay: 600 });
  await paste(page, "photo");
  await page.locator("form button[type=submit]").click();
  await expect(page.locator("form button[type=submit]")).toHaveText("Reading link");
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].options).toMatchObject({ mode: "image", container: "original" });
});

test("rapid switching ends in a consistent state", async ({ page }) => {
  await open(page);
  await paste(page, "one");
  await expect(page.getByText("First video")).toBeVisible();
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>("[aria-label='Save as'] button")];
    for (let i = 0; i < 100; i += 1) buttons[i % 3].click();
    buttons[1].click();
  });
  await expect(mode(page, "Audio")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[aria-label='Save as'] [aria-pressed=true]")).toHaveCount(1);
  await expect(box(page, "Format")).toHaveText("MP3");
  await expect(page.locator("form button[type=submit]")).toHaveText("Download audio");
});

test("menus work from the keyboard and close the way people expect", async ({ page }) => {
  await open(page);
  await paste(page, "one");
  await mode(page, "Audio").click();
  const format = box(page, "Format");
  const list = page.getByRole("listbox");
  await format.focus();
  await page.keyboard.press("ArrowDown");
  await expect(list).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  const active = await format.getAttribute("aria-activedescendant");
  await expect(page.locator(`[id="${active}"]`)).toContainText("AAC");
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(format).toHaveText("AAC");
  await expect(format).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.type("fl");
  await page.keyboard.press("Enter");
  await expect(format).toHaveText("FLAC");
  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(format).toHaveText("FLAC");
  await format.click();
  await page.locator("h1").click();
  await expect(list).toHaveCount(0);
  await format.click();
  await expect(page.getByRole("option", { selected: true })).toContainText("FLAC");
  await page.keyboard.press("Tab");
  await expect(list).toHaveCount(0);
  await expect(page.locator("select")).toHaveCount(0);
});

test("the queue reacts at once, even when the server is slow", async ({ page }) => {
  const job = (n: number, status: string) => ({
    id: String(n).padStart(32, "0"), url: "https://a.b", title: `Job ${n}`, uploader: null, site: null, duration: null, options: { mode: "video", container: "mp4" }, status, error_code: null, error_message: null,
    warnings: [], has_thumb: false, files_available: status === "done", created_at: n, finished_at: null, expires_at: null, files: status === "done" ? [{ position: 0, name: "a.mp4", size: 9, kind: "media" }] : [], progress: null,
  });
  const jobs = [job(1, "done"), job(2, "done"), job(3, "running"), job(4, "done")];
  await page.addInitScript((all) => { // a stream that repeats the server's older view the whole time
    class Fake extends EventTarget { constructor() { super(); setInterval(() => this.dispatchEvent(new MessageEvent("snapshot", { data: JSON.stringify({ jobs: all }) })), 100); } close() {} }
    Object.assign(window, { EventSource: Fake });
  }, jobs);
  await page.route("**/api/jobs/**", async (route) => { await new Promise((r) => setTimeout(r, 3000)); await route.fulfill({ status: route.request().url().endsWith("4") ? 500 : 200, json: job(3, "running") }).catch(() => undefined); });
  await page.goto("/");
  const rows = page.locator("section[aria-labelledby=queue-title] li");
  await expect(rows).toHaveCount(4);
  const within = { timeout: 400 };
  await page.getByRole("button", { name: "Delete Job 1" }).click();
  await expect(rows).toHaveCount(3, within);
  await page.getByRole("button", { name: "Cancel Job 3" }).click();
  await expect(rows.filter({ hasText: "Job 3" })).toContainText("Cancelled", within);
  await page.getByRole("button", { name: "Delete Job 4" }).click();
  await expect(rows).toHaveCount(2, within);
  await page.waitForTimeout(600); // older snapshots keep arriving and must not bring anything back
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "Job 3" })).toContainText("Cancelled");
  await expect(rows.filter({ hasText: "Job 4" })).toHaveCount(1, { timeout: 5000 }); // the server refused, so it returns
});

for (const width of [320, 375, 390, 430, 768, 1024, 1440, 1920]) {
  test(`fits a ${width} pixel wide window`, async ({ browser }) => {
    const phone = width < 768;
    const context = await browser.newContext({ viewport: { width, height: phone ? 700 : 900 }, hasTouch: phone, isMobile: phone, baseURL: "http://localhost:8123" });
    const page = await context.newPage();
    await open(page);
    await paste(page, "one");
    await expect(page.getByText("First video")).toBeVisible();
    const tap = (target: ReturnType<typeof mode>) => (phone ? target.tap() : target.click());
    for (const name of ["Video", "Audio", "Image"]) {
      await tap(mode(page, name));
      const toggle = page.getByRole("button", { name: "More options" });
      if (await toggle.count()) await tap(toggle);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} scrolls sideways`).toBeLessThanOrEqual(0);
      const small = await page.evaluate((min) => [...document.querySelectorAll<HTMLElement>("form button, form input:not([type=checkbox]):not([type=radio]):not([type=range]), form label")]
        .filter((el) => el.offsetParent && el.getBoundingClientRect().height < min - 0.5 && !el.querySelector("input:not([type=checkbox]):not([type=radio])")).map((el) => `${el.innerText || el.ariaLabel} ${el.getBoundingClientRect().height}`), phone ? 38 : 30);
      expect(small, "too small to tap").toEqual([]);
      if (phone) for (const target of [mode(page, name), box(page, "Format"), page.locator("form button[type=submit]")]) expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      for (const label of ["Format", "Quality"]) {
        if (await box(page, label).getAttribute("aria-disabled")) continue;
        await tap(box(page, label));
        await page.getByRole("listbox").evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
        const list = (await page.getByRole("listbox").boundingBox())!;
        expect(list.x).toBeGreaterThanOrEqual(0);
        expect(list.y).toBeGreaterThanOrEqual(0);
        expect(list.x + list.width).toBeLessThanOrEqual(width);
        expect(list.y + list.height).toBeLessThanOrEqual((phone ? 700 : 900) + 1);
        await tap(page.getByRole("option").nth(1) as ReturnType<typeof mode>);
        await expect(page.getByRole("listbox")).toHaveCount(0);
      }
    }
    if (phone) expect((await page.locator("form button[type=submit]").boundingBox())!.width).toBeGreaterThan(width * 0.8);
    await context.close();
  });
}
