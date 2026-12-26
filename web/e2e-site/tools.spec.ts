import { existsSync, readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { decodes, file, packets, pixel, played, probe, shown } from "./fixtures";

/* Real files go through the published page with no server behind it, and what the browser saved is inspected with FFprobe. */

const pick = async (page: Page, name: string, option: string) => {
  const box = page.getByRole("combobox", { name, exact: true });
  if ((await box.innerText()) === option) return;
  await box.click();
  await page.getByRole("option", { name: new RegExp(`^${option.replace(".", "\\.")}`) }).first().click();
};
const add = async (page: Page, path: string, ...names: string[]) => {
  await page.goto(path);
  await page.getByLabel("File to convert").setInputFiles(names.map(file));
  await expect(page.locator("form button[type=submit]")).toBeVisible({ timeout: 30_000 });
};
const save = async (page: Page) => {
  const said: string[] = [];
  page.on("console", (message) => { if (message.type() !== "log") said.push(message.text()); });
  const saved = page.waitForEvent("download", { timeout: 45_000 }).catch(async () => { throw new Error(`Nothing was saved. The queue says: ${await page.locator("main li").first().innerText()}\n${said.join("\n")}`); });
  await page.locator("form button[type=submit]").click();
  const failed = page.locator("li .text-error").first();
  // Firefox (seen in version 159, not in 157) saves pictures like WEBP and then shows the saved file in a tab. Playwright does not count that as a download.
  const shownFile = page.context().waitForEvent("page", { timeout: 45_000 }).then(async (tab) => { await tab.waitForURL(/^file:/); const path = fileURLToPath(tab.url()); await tab.close(); return { path: async () => path, suggestedFilename: () => basename(path) }; });
  shownFile.catch(() => undefined);
  const download = await Promise.race([saved, ...(page.context().browser()?.browserType().name() === "firefox" ? [shownFile] : []), failed.waitFor({ timeout: 50_000 }).then(async () => { throw new Error(await failed.innerText()); })]);
  const path = await download.path();
  if (!/\.(jpg|png|webp)$/.test(download.suggestedFilename())) expect(decodes(path)).toBe("");
  return { name: download.suggestedFilename(), path };
};
const more = (page: Page) => page.getByRole("button", { name: "More options" }).click();
const stream = (path: string, type: string) => probe(path).streams.find((s) => s.codec_type === type && !s.disposition.attached_pic)!;
const length = (path: string) => Number(probe(path).format.duration);

test("video to MP3 @every", async ({ page }) => {
  await add(page, "video-to-mp3/", "clip.mp4");
  const { name, path } = await save(page);
  expect(name).toBe("clip.mp3");
  expect(probe(path).streams.map((s) => s.codec_name)).toEqual(["mp3"]);
  expect(length(path)).toBeCloseTo(6, 0);
});

for (const [format, codec, quality] of [["MP3", "mp3", "256 kbps"], ["M4A", "aac", "192 kbps"], ["AAC", "aac", "128 kbps"], ["OPUS", "opus", "96 kbps"], ["FLAC", "flac", "16-bit"], ["WAV", "pcm_s24le", "24-bit"], ["Original audio", "mp3", "Original quality"]]) {
  test(`audio as ${format}`, async ({ page }) => {
    await add(page, "audio-converter/", "song.mp3");
    await pick(page, "Format", format);
    await pick(page, "Quality", quality);
    const { path } = await save(page);
    expect(stream(path, "audio").codec_name).toBe(codec);
    expect(Math.abs((format === "AAC" ? played(path) : length(path)) - 5)).toBeLessThan(0.2);
    if (format === "MP3") expect(Number(stream(path, "audio").bit_rate)).toBe(256_000);
  });
}

for (const [format, video, audio] of [["MP4", "h264", "aac"], ["MKV", "h264", "aac"], ["WEBM", "vp9", "opus"], ["MOV", "h264", "aac"]]) {
  test(`video as ${format}, at 480p`, async ({ page }) => {
    await add(page, "video-converter/", "clip.mp4");
    await pick(page, "Format", format);
    await pick(page, "Quality", "480p");
    const { name, path } = await save(page);
    expect(name).toBe(`clip${format === "MP4" ? " - converted" : ""}.${format.toLowerCase()}`);
    expect(stream(path, "video")).toMatchObject({ codec_name: video, height: 480 });
    expect(stream(path, "audio")).toMatchObject({ codec_name: audio });
    expect(length(path)).toBeCloseTo(6, 0);
  });
}

test("moving a video to another container copies it without loss", async ({ page }) => {
  await add(page, "video-converter/", "clip.mp4");
  await pick(page, "Format", "MKV");
  const { path } = await save(page);
  expect(stream(path, "video")).toMatchObject({ codec_name: "h264", height: 720 });
  expect(Math.abs(statSync(path).size / statSync(file("clip.mp4")).size - 1)).toBeLessThan(0.03);
});

test("compressing makes a smaller video that still plays @every", async ({ page }) => {
  await add(page, "video-compressor/", "noisy.mp4");
  await expect(page.getByRole("combobox", { name: "Compression" })).toHaveText("Balanced");
  const { path } = await save(page);
  expect(statSync(path).size).toBeLessThan(statSync(file("noisy.mp4")).size * 0.65);
  expect(stream(path, "video")).toMatchObject({ codec_name: "h264", height: 720 });
});

/** Lets the worker find another browser than the one it runs in. */
const pretend = (context: BrowserContext, code: string) => context.route("**/worker/worker-*.js", async (route) => { const response = await route.fetch(); await route.fulfill({ response, body: code + await response.text() }); });
// DROP gets the next worker ready in advance, and a test can be over before that one is there.
test.afterEach(({ context }) => context.unrouteAll({ behavior: "ignoreErrors" }));
/** What many phones have: an encoder for nothing but the simplest profile of H.264. */
const PHONE = `{ const richer = /^avc1\\.(64|4d)/i, { isConfigSupported } = VideoEncoder, { configure } = VideoEncoder.prototype;
  VideoEncoder.isConfigSupported = async (config) => (richer.test(config.codec) ? { supported: false, config } : isConfigSupported.call(VideoEncoder, config));
  VideoEncoder.prototype.configure = function (config) { if (richer.test(config.codec)) throw new DOMException("Unsupported", "NotSupportedError"); return configure.call(this, config); }; }`;

test("a phone's own H.264 encoder is used, not the slow converter", async ({ page, context }) => {
  await pretend(context, PHONE);
  await context.route("**/engine/**", (route) => route.abort());
  await add(page, "video-compressor/", "noisy.mp4");
  const { path } = await save(page);
  expect(stream(path, "video")).toMatchObject({ codec_name: "h264", profile: expect.stringMatching(/Baseline/), height: 720 });
});

/** iPhones before iOS 18: a canvas of more than 16 megapixels stays empty, without a complaint. */
const OLD_IPHONE = `{ const { getContext } = OffscreenCanvas.prototype;
  OffscreenCanvas.prototype.getContext = function (...args) { const context = getContext.apply(this, args); if (this.width * this.height > 4096 * 4096) context.fillRect = context.drawImage = () => undefined; return context; }; }`;

test("a photo of 24 megapixels keeps its size", async ({ page }) => {
  await add(page, "image-converter/", "photo24.jpg");
  expect(stream((await save(page)).path, "video")).toMatchObject({ width: 5712, height: 4284 });
  await expect(page.getByText("opened the photo smaller")).toHaveCount(0);
});

test("an old iPhone says that a photo is too large, and makes it smaller", async ({ page, context }) => {
  await pretend(context, OLD_IPHONE);
  await add(page, "image-converter/", "photo24.jpg");
  await page.locator("form button[type=submit]").click();
  await expect(page.getByText("This picture is too large for this browser. A smaller width under More options helps.")).toBeVisible({ timeout: 20_000 });
  await add(page, "image-converter/", "photo24.jpg");
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByLabel("Width in pixels").fill("4000");
  const { path } = await save(page);
  expect(stream(path, "video")).toMatchObject({ width: 4000, height: 3000 });
  expect(pixel(path, 3900, 2900).some((part) => part > 0)).toBe(true);
});

/** Seen on an iPhone: a very large picture gets lost on the way, and the browser writes one black dot instead. */
const LOSES_PICTURES = `{ const { convertToBlob } = OffscreenCanvas.prototype;
  OffscreenCanvas.prototype.convertToBlob = function (options) { const dot = new OffscreenCanvas(1, 1); dot.getContext("2d"); return convertToBlob.call(this.width > 4096 ? dot : this, options); }; }`;

for (const format of ["JPG", "PNG"]) {
  test(`a picture that the browser lost is not called finished: ${format}`, async ({ page, context }) => {
    await pretend(context, LOSES_PICTURES);
    await add(page, "image-converter/", "photo24.jpg");
    await pick(page, "Format", format);
    await page.locator("form button[type=submit]").click();
    await expect(page.getByText("This picture is too large for this browser. A smaller width under More options helps.")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("main li").getByRole("button", { name: /^Save / })).toHaveCount(0);
  });
}

/** Safari on a slow iPhone: it draws only when the result is asked for, and gives up when it has to write a large one in the same go. */
const DRAWS_LATER = `{ const { convertToBlob } = OffscreenCanvas.prototype, { drawImage, getImageData } = OffscreenCanvasRenderingContext2D.prototype, waiting = new WeakSet();
  OffscreenCanvasRenderingContext2D.prototype.drawImage = function (...all) { waiting.add(this.canvas); return drawImage.apply(this, all); };
  OffscreenCanvasRenderingContext2D.prototype.getImageData = function (...all) { waiting.delete(this.canvas); return getImageData.apply(this, all); };
  OffscreenCanvas.prototype.convertToBlob = function (options) { return this.width > 4096 && waiting.has(this) ? Promise.reject(new DOMException("The encoding operation failed.", "EncodingError")) : convertToBlob.call(this, options); }; }`;

test("a large photo is drawn before it is written", async ({ page, context }) => {
  await pretend(context, DRAWS_LATER);
  await add(page, "image-converter/", "photo24.jpg");
  expect(stream((await save(page)).path, "video")).toMatchObject({ width: 5712, height: 4284 });
});

test("a picture that the browser cannot write is refused in plain words", async ({ page, context }) => {
  await pretend(context, `{ const { convertToBlob } = OffscreenCanvas.prototype;
    OffscreenCanvas.prototype.convertToBlob = function (options) { return this.width > 4096 ? Promise.reject(new DOMException("The encoding operation failed.", "EncodingError")) : convertToBlob.call(this, options); }; }`);
  await add(page, "image-converter/", "photo24.jpg");
  await page.locator("form button[type=submit]").click();
  await expect(page.getByText("This picture is too large for this browser. A smaller width under More options helps.")).toBeVisible({ timeout: 20_000 });
});

/** Chrome on a phone with little memory: a large photo is opened at seven eighths of its size. */
const LITTLE_MEMORY = `{ const open = createImageBitmap;
  self.createImageBitmap = async (source, ...rest) => { const full = await open(source, ...rest); return source instanceof Blob && full.width > 4000 ? open(full, { resizeWidth: Math.round(full.width * 7 / 8), resizeHeight: Math.round(full.height * 7 / 8) }) : full; }; }`;

for (const name of ["photo24.jpg", "photo24-filled.jpg"]) {
  test(`DROP says when the browser opened a photo smaller: ${name}`, async ({ page, context }) => {
    await pretend(context, LITTLE_MEMORY);
    await add(page, "image-converter/", name);
    expect(stream((await save(page)).path, "video")).toMatchObject({ width: 4998, height: 3749 });
    await expect(page.getByText("To save memory, this browser opened the photo smaller: 4998 × 3749 instead of 5712 × 4284.")).toBeVisible();
  });
}

test("compressing to a size stays under it", async ({ page }) => {
  await add(page, "video-compressor/", "noisy.mp4");
  await pick(page, "Compression", "Target size");
  await page.getByLabel("Target size in megabytes").fill("3");
  const { path } = await save(page);
  expect(statSync(path).size).toBeLessThanOrEqual(3 * 1024 * 1024);
  expect(statSync(path).size).toBeGreaterThan(1024 * 1024);
});

test("a target size never makes a video larger", async ({ page }) => {
  await add(page, "video-compressor/", "clip.mp4");
  await pick(page, "Compression", "Target size");
  await page.getByLabel("Target size in megabytes").fill("25");
  const { path } = await save(page);
  expect(statSync(path).size).toBeLessThanOrEqual(statSync(file("clip.mp4")).size * 1.02);
  await expect(page.getByText("This file was already below 25 MB, so it was not compressed.")).toBeVisible();
});

// Nothing in an AVI can move over as it is. The first one is below the target already and must not grow, the second needs more than one try to get there.
for (const name of ["talk.avi", "short.avi"]) {
  test(`a target size holds for old formats too: ${name}`, async ({ page }) => {
    const limit = name === "short.avi" ? 1 : Math.ceil((statSync(file(name)).size / 1024 / 1024) * 100) / 100;
    await add(page, "compress-video-to-size/", name);
    await page.getByLabel("Target size in megabytes").fill(String(limit));
    const { path } = await save(page);
    expect(statSync(path).size).toBeLessThanOrEqual(limit * 1024 * 1024);
    expect(stream(path, "video")).toMatchObject({ codec_name: "h264" });
    await expect(page.locator("main li").getByText("not compressed")).toHaveCount(0);
  });
}

test("a video is cut at the exact frame @every", async ({ page }) => {
  await add(page, "video-trimmer/", "colours.mp4");
  await page.getByLabel("Start time").fill("0:01");
  await page.getByLabel("End time").fill("0:03");
  const { path } = await save(page);
  expect(length(path)).toBeCloseTo(2, 0);
  const [r, g, b] = pixel(path, 100, 100);
  expect([g > 180, r < 90, b < 90]).toEqual([true, true, true]); // green begins at 0:01
  expect(pixel(path, 100, 100, 1.5)[2]).toBeGreaterThan(180); // and blue follows
});

test("a video is cut without re-encoding", async ({ page }) => {
  await add(page, "video-trimmer/", "colours.mp4");
  await page.getByLabel("End time").fill("0:02");
  await page.getByText("Cut at the exact frame").click();
  const { path } = await save(page);
  expect(length(path)).toBeCloseTo(2, 0);
  expect(pixel(path, 100, 100)[0]).toBeGreaterThan(180);
});

test("original audio is cut without re-encoding", async ({ page }) => {
  await add(page, "audio-trimmer/", "clip.mp4");
  await pick(page, "Format", "Original audio");
  await page.getByLabel("End time").fill("3");
  const { name, path } = await save(page);
  expect(name).toBe("clip.m4a");
  expect(stream(path, "audio").codec_name).toBe("aac");
  expect(Math.abs(length(path) - 3)).toBeLessThan(0.3);
});

test("audio is cut", async ({ page }) => {
  await add(page, "audio-trimmer/", "song.mp3");
  await page.getByLabel("Start time").fill("1.5");
  await page.getByLabel("End time").fill("4");
  const { path } = await save(page);
  expect(Math.abs(length(path) - 2.5)).toBeLessThan(0.12);
});

test("a frame of a video as a picture @every", async ({ page }) => {
  await add(page, "video-to-image/", "colours.mp4");
  await page.getByLabel("Frame time").fill("1.5");
  await pick(page, "Format", "PNG");
  const { name, path } = await save(page);
  expect(name).toBe("colours at 1.5s.png");
  expect(stream(path, "video")).toMatchObject({ codec_name: "png", width: 320, height: 240 });
  expect(pixel(path, 100, 100)[1]).toBeGreaterThan(180);
});

for (const [format, codec] of [["JPG", "mjpeg"], ["PNG", "png"], ["WEBP", "webp"]]) {
  test(`picture as ${format}, resized @every`, async ({ page }) => {
    await add(page, "image-converter/", "photo.png");
    await pick(page, "Format", format);
    await more(page);
    await page.getByLabel("Width in pixels").fill("600");
    const { path } = await save(page);
    expect(stream(path, "video")).toMatchObject({ codec_name: codec, width: 600, height: 400 });
  });
}

test("a lower picture quality gives a smaller file", async ({ page }) => {
  const sizes = [];
  for (const quality of ["Highest quality", "Compressed"]) {
    await add(page, "image-converter/", "photo.webp");
    await pick(page, "Quality", quality);
    sizes.push(statSync((await save(page)).path).size);
  }
  expect(sizes[1]).toBeLessThan(sizes[0] / 2);
});

for (const name of ["photo.bmp", "photo.avif", "exif.jpg"]) {
  test(`${name} opens`, async ({ page }) => {
    await add(page, "image-converter/", name);
    await pick(page, "Format", "WEBP");
    expect(stream((await save(page)).path, "video")).toMatchObject({ codec_name: "webp", width: 1200, height: 800 });
  });
}

test("camera details stay out of a converted photo", async ({ page }) => {
  expect(readFileSync(file("exif.jpg")).includes("SECRETCAMERA")).toBe(true);
  await add(page, "image-converter/", "exif.jpg");
  await pick(page, "Format", "JPG");
  const { path } = await save(page);
  expect(stream(path, "video")).toMatchObject({ width: 1200, height: 800 });
  expect(readFileSync(path).includes("SECRETCAMERA")).toBe(false);
});

test("transparent parts become white in JPG", async ({ page }) => {
  await add(page, "image-converter/", "see-through.png");
  expect(Math.min(...pixel((await save(page)).path, 50, 50))).toBeGreaterThan(245);
});

test("title, artist and cover survive a new format", async ({ page }) => {
  await add(page, "audio-converter/", "tagged.mp3");
  await expect(page.getByText("A Test Song")).toBeVisible();
  await pick(page, "Format", "M4A");
  const { path } = await save(page);
  expect(probe(path).format.tags).toMatchObject({ title: "A Test Song", artist: "Someone" });
  expect(probe(path).streams.some((s) => s.disposition.attached_pic)).toBe(true);
});

test("a 96 kHz recording becomes an MP3", async ({ page }) => {
  await add(page, "audio-converter/", "deep.flac");
  const { path } = await save(page);
  expect(stream(path, "audio")).toMatchObject({ codec_name: "mp3", sample_rate: "48000" });
});

test("a video filmed upright stays upright", async ({ page }) => {
  await add(page, "video-converter/", "phone.mp4");
  await pick(page, "Quality", "360p");
  await more(page);
  await pick(page, "Compression", "Light");
  const { path } = await save(page);
  expect(shown(path)).toEqual([360, 640]);
});

for (const name of ["tone.caf", "tone.aiff", "tone.wma", "tone.amr"]) {
  test(`${name} becomes MP3`, async ({ page }) => {
    test.skip(!existsSync(file(name)), "this FFmpeg cannot write it");
    await add(page, "audio-converter/", name);
    const { path } = await save(page);
    expect(stream(path, "audio").codec_name).toBe("mp3");
    expect(length(path)).toBeCloseTo(4, 0);
  });
}

for (const name of ["old.avi", "old.wmv", "old.flv", "stream.ts", "clip.mkv", "clip.webm"]) {
  test(`${name} becomes MP4 with a preview`, async ({ page }) => {
    await add(page, "video-converter/", name);
    await expect(page.locator("form img")).toBeVisible();
    const { path } = await save(page);
    expect(stream(path, "video").codec_name).toMatch(name === "clip.webm" ? /vp9/ : /h264/);
    expect(stream(path, "audio").codec_name).toMatch(/aac|mp3/);
    expect(length(path)).toBeCloseTo(4, 0);
  });
}

test("an old video becomes WEBM", async ({ page }) => {
  await add(page, "video-converter/", "old.wmv");
  await pick(page, "Format", "WEBM");
  const { path } = await save(page);
  expect(stream(path, "video")).toMatchObject({ codec_name: "vp9", width: 640 });
  expect(stream(path, "audio").codec_name).toBe("opus");
  expect(length(path)).toBeCloseTo(4, 0);
});

test("a GIF becomes a video, and can be cut as a GIF", async ({ page }) => {
  await add(page, "video-converter/", "loop.gif");
  await pick(page, "Format", "MP4");
  expect(stream((await save(page)).path, "video")).toMatchObject({ codec_name: "h264", width: 200 });
  await add(page, "video-converter/", "loop.gif");
  await pick(page, "Format", "GIF");
  await more(page);
  await page.getByLabel("End time").fill("1");
  const { path } = await save(page);
  expect(probe(path).format.format_name).toBe("gif");
  expect(length(path)).toBeCloseTo(1, 0);
});

test("even volume reaches the streaming level", async ({ page }) => {
  await add(page, "audio-converter/", "quiet.wav");
  await more(page);
  await page.getByText("Even out the volume").click();
  const { path } = await save(page);
  expect(statSync(path).size).toBeGreaterThan(10_000);
  expect(stream(path, "audio").codec_name).toBe("mp3");
});

test("several files at once, one row each", async ({ page }) => {
  await add(page, "", "photo.png", "song.mp3", "colours.mp4");
  await page.locator("form button[type=submit]").click();
  await expect(page.getByRole("link", { name: /^Save / })).toHaveCount(3, { timeout: 40_000 });
});

test("an Ogg video keeps its picture", async ({ page }) => {
  test.skip(!existsSync(file("old.ogv")), "this FFmpeg cannot write Theora");
  await add(page, "video-converter/", "old.ogv");
  await expect(page.locator("form")).toContainText("360p");
  const { path } = await save(page);
  expect(stream(path, "video")).toMatchObject({ codec_name: "h264", height: 360 });
  expect(stream(path, "audio")).toMatchObject({ codec_name: "aac" });
});

test("extract-audio copies the sound as it is", async ({ page }) => {
  await add(page, "extract-audio/", "clip.mp4");
  const { name, path } = await save(page);
  expect(name).toBe("clip.m4a");
  expect(packets(path, "a")).toBe(packets(file("clip.mp4"), "a"));
  await add(page, "extract-audio/", "clip.webm");
  expect((await save(page)).name).toBe("clip.opus");
});

test("mov-to-mp4 moves the picture over without loss", async ({ page }) => {
  await add(page, "mov-to-mp4/", "clip.mov");
  const { name, path } = await save(page);
  expect(name).toBe("clip.mp4");
  expect(packets(path, "v")).toBe(packets(file("clip.mov"), "v"));
});

test("compress-video-to-size starts with a size and keeps it", async ({ page }) => {
  await add(page, "compress-video-to-size/", "noisy.mp4");
  await expect(page.getByLabel("Target size in megabytes")).toHaveValue("25");
  await page.getByLabel("Target size in megabytes").fill("5");
  const { path } = await save(page);
  expect(statSync(path).size).toBeLessThanOrEqual(5 * 1024 * 1024);
  expect(statSync(path).size).toBeGreaterThan(3 * 1024 * 1024);
});

for (const [slug, source, codec] of [["webp-to-jpg", "photo.webp", "mjpeg"], ["png-to-jpg", "photo.png", "mjpeg"], ["jpg-to-png", "plain.jpg", "png"]]) {
  test(`${slug} is set up for it`, async ({ page }) => {
    test.skip(!existsSync(file(source)), "this FFmpeg cannot write the source");
    await add(page, `${slug}/`, source);
    const { name, path } = await save(page);
    expect(name).toBe(`${source.split(".")[0]}.${slug.split("-to-")[1]}`);
    expect(stream(path, "video")).toMatchObject({ codec_name: codec, width: stream(file(source), "video").width });
  });
}
