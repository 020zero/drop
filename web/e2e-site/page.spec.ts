import { statSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { SOURCES, TOOLS } from "../lib/tools";
import { file } from "./fixtures";

const { origin: ORIGIN } = new URL(process.env.DROP_SITE_URL ?? "http://localhost:8130/drop/");
const add = async (page: Page, name: string) => {
  await page.getByLabel("File to convert").setInputFiles(file(name));
  await expect(page.locator("form button[type=submit]")).toBeVisible({ timeout: 30_000 });
};
const convert = (page: Page) => page.locator("form button[type=submit]").click();
/** Everything the page complains about, including blocked scripts. */
const complaints = (page: Page) => {
  const found: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") found.push(message.text()); });
  page.on("pageerror", (error) => found.push(error.message));
  return found;
};

test("a file never leaves the device @every", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (request) => { if (!["GET", "HEAD"].includes(request.method()) || !request.url().replace("blob:", "").startsWith(`${ORIGIN}/`) || request.postData()) sent.push(`${request.method()} ${request.url()}`); });
  const errors = complaints(page);
  await page.goto("");
  await add(page, "song.mp3");
  await convert(page);
  await expect(page.getByRole("link", { name: /^Save / })).toBeVisible({ timeout: 30_000 });
  expect(sent).toEqual([]);
  expect(errors).toEqual([]);
});

test("the page may not talk to other addresses", async ({ page }) => {
  await page.goto("");
  expect(await page.evaluate(() => fetch("https://example.com/").then(() => "sent", () => "blocked"))).toBe("blocked");
  expect(await page.evaluate(() => fetch("http://localhost:8000/api/health").then(() => "sent", () => "blocked"))).toBe("blocked");
});

test("works without internet after the first visit", async ({ page, context }) => {
  await page.goto("video-to-mp3/");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await context.setOffline(true);
  await page.goto("video-to-mp3/");
  await add(page, "clip.mp4");
  const saved = page.waitForEvent("download");
  await convert(page);
  expect((await saved).suggestedFilename()).toBe("clip.mp3");
  await page.getByRole("link", { name: "Image converter" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Image converter");
  await add(page, "photo.png");
  const picture = page.waitForEvent("download");
  await convert(page);
  expect(statSync(await (await picture).path()).size).toBeGreaterThan(1000);
});

test("a kind that needs the converter says so when it cannot be loaded", async ({ page, context }) => {
  await page.goto("");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await context.setOffline(true);
  await page.getByLabel("File to convert").setInputFiles(file("old.wmv"));
  await expect(page.getByText("The converter for this kind of file could not be loaded.")).toBeVisible();
});

test("the converter for old formats works without internet once it was used", async ({ page, context }) => {
  await page.goto("video-to-mp3/");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await add(page, "old.wmv");
  await expect.poll(() => page.evaluate(async () => { for (const name of await caches.keys()) if (name.startsWith("drop-engine-")) return (await (await caches.open(name)).keys()).length; return 0; }), { timeout: 20_000 }).toBe(2);
  await context.setOffline(true);
  await page.goto("video-to-mp3/");
  await add(page, "old.wmv");
  const saved = page.waitForEvent("download");
  await convert(page);
  expect((await saved).suggestedFilename()).toBe("old.mp3");
});

test("a link explains itself and offers DROP, without a download button @every", async ({ page }) => {
  await page.goto("");
  await page.getByRole("textbox").fill("https://www.youtube.com/watch?v=abc123");
  await expect(page.getByText("YouTube links need the DROP app")).toBeVisible();
  await expect(page.locator("form button[type=submit]")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Get DROP for Windows" })).toHaveAttribute("href", "https://github.com/020zero/drop/releases/latest");
  await expect(page.getByRole("link", { name: "Open in my DROP" })).toHaveAttribute("href", `http://localhost:8000/#link=${encodeURIComponent("https://www.youtube.com/watch?v=abc123")}`);
  await page.getByRole("textbox").press("Enter");
  await expect(page.getByText("YouTube links need the DROP app")).toBeVisible();
  await page.getByRole("textbox").fill("");
  await expect(page.getByText("YouTube links need the DROP app")).toHaveCount(0);
});

test("a conversion can be cancelled, repeated and deleted", async ({ page }) => {
  await page.goto("video-converter/");
  await add(page, "old.wmv");
  await page.getByRole("combobox", { name: "Format", exact: true }).click();
  await page.getByRole("option", { name: /^WEBM/ }).click(); // slow, because FFmpeg has to do it
  await convert(page);
  await page.getByRole("button", { name: /^Cancel / }).click();
  await expect(page.getByText("Cancelled")).toBeVisible();
  await page.getByRole("button", { name: /^Retry / }).click();
  await expect(page.getByRole("link", { name: /^Save / })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Delete / }).click();
  await expect(page.getByRole("heading", { name: /^Queue/ })).toHaveCount(0);
  // The result is gone from the browser's disk space too.
  await expect.poll(() => page.evaluate(async () => { const names = []; for await (const name of (await (await navigator.storage.getDirectory()).getDirectoryHandle("drop", { create: true }) as unknown as { keys: () => AsyncIterable<string> }).keys()) names.push(name); return names; })).toEqual([]);
});

test("a file that is no media says so", async ({ page }) => {
  await page.goto("");
  await page.getByLabel("File to convert").setInputFiles({ name: "notes.mp4", mimeType: "video/mp4", buffer: Buffer.from("not a video at all ".repeat(200)) });
  await expect(page.getByText("This file is not a media format DROP can read, or it is damaged.")).toBeVisible({ timeout: 20_000 });
});

test("the queue survives a visit to another tool", async ({ page }) => {
  await page.goto("audio-converter/");
  await add(page, "song.mp3");
  await convert(page);
  await expect(page.getByRole("link", { name: /^Save / })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("link", { name: "Video trimmer" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Video trimmer");
  await expect(page.getByRole("link", { name: /^Save / })).toBeVisible();
});

for (const { slug, heading, title, description } of [...TOOLS, ...SOURCES, { slug: "privacy", heading: "Privacy", title: "", description: "" }, { slug: "", heading: "Less clicking. More converting.", title: "", description: "" }, { slug: "media-downloader", heading: "Open-source media downloader", title: "", description: "" }]) {
  test(`/${slug} is ready for search and for phones`, async ({ page, request }) => {
    const html = await (await request.get(slug ? `${slug}/` : "")).text();
    const path = `https://020zero.github.io/drop/${slug ? `${slug}/` : ""}`;
    expect(html).toContain(`<link rel="canonical" href="${path}"/>`);
    expect(html).toContain('<meta property="og:image" content="https://020zero.github.io/drop/social.png"/>');
    expect(html).not.toContain("noindex");
    if (title) { expect(title.length).toBeLessThanOrEqual(65); expect(description.length).toBeLessThanOrEqual(160); }
    const errors = complaints(page);
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto(slug ? `${slug}/` : "");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const small = await page.locator("main a:visible, main button:visible, nav a:visible").evaluateAll((all) => all.filter((el) => { const { height } = el.getBoundingClientRect(); return height < 40 && !el.closest("dd, p, header"); }).map((el) => el.textContent));
    expect(small).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("unknown pages lead back", async ({ page }) => {
  await page.goto("nothing-here/");
  await page.getByRole("link", { name: "Go to the converter" }).click();
  await expect(page).toHaveURL(`${ORIGIN}/drop/`);
});
