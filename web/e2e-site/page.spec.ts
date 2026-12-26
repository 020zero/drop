import { readFileSync, statSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { PAGES } from "../lib/tools";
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

test("everything on a phone is large enough for a finger", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const small = () => page.evaluate(() => [...document.querySelectorAll("a, button, summary, input, textarea, [role=combobox]")]
    .filter((e) => e.checkVisibility() && !e.closest("label") && !e.classList.contains("sr-only") && !e.closest(".sr-only"))
    .map((e) => ({ name: e.getAttribute("aria-label") ?? e.textContent!.trim().slice(0, 40), ...e.getBoundingClientRect().toJSON() as DOMRect }))
    .filter((box) => box.width > 1 && box.height < 40).map((box) => `${box.name}: ${Math.round(box.width)}x${Math.round(box.height)}`));
  await page.goto("");
  // Nothing can be dropped there, and the longer text would not fit.
  await expect(page.getByRole("textbox")).toHaveAttribute("placeholder", "Paste a link");
  expect(await small()).toEqual([]);
  await add(page, "song.mp3");
  await convert(page);
  await expect(page.getByRole("link", { name: /^Save / })).toBeVisible({ timeout: 30_000 });
  expect(await small()).toEqual([]);
  await context.close();
});

test("Chrome on Android opens its newer picker, which leaves the camera alone and keeps names", async ({ browser }) => {
  const context = await browser.newContext({ userAgent: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36" });
  const page = await context.newPage();
  await page.addInitScript((song) => {
    const seen: unknown[] = [];
    Object.assign(window, { seen, showOpenFilePicker: async (options: unknown) => {
      if (seen.push(options) === 1) throw new DOMException("The user aborted a request.", "AbortError");
      return [{ getFile: async () => new File([Uint8Array.from(atob(song), (c) => c.charCodeAt(0))], "Voice 12.mp3", { type: "audio/mpeg" }) }];
    } });
  }, readFileSync(file("song.mp3")).toString("base64"));
  let old = 0;
  page.on("filechooser", () => { old += 1; });
  await page.goto("");
  await page.getByRole("button", { name: "Choose files" }).click(); // closed again without a choice
  await page.getByRole("button", { name: "Choose files" }).click();
  await expect(page.locator("form button[type=submit]")).toBeVisible({ timeout: 30_000 });
  await convert(page);
  await expect(page.getByRole("link", { name: /^Save / })).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => (window as unknown as { seen: unknown[] }).seen)).toEqual(Array(2).fill({ multiple: true, types: [{ accept: { "video/*": expect.arrayContaining([".mkv", ".mp3", ".flac", ".opus"]), "audio/*": [], "image/*": [] } }] }));
  expect(old).toBe(0);
  await context.close();
});

for (const [name, system] of [["an iPhone", "iPhone; CPU iPhone OS 18_7 like Mac OS X"], ["a Mac", "Macintosh; Intel Mac OS X 10_15_7"]]) {
  test(`${name} ${name === "a Mac" ? "is told which files fit" : "may choose any file, because it greys out what it does not know"}`, async ({ browser }) => {
    const context = await browser.newContext({ userAgent: `Mozilla/5.0 (${system}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15` });
    const page = await context.newPage();
    for (const [path, asked] of [["image-converter/", "image/*"], ["mov-to-mp4/", ".mov"], ["audio-converter/", ".opus"], ["", ".mkv"]]) {
      await page.goto(path);
      const opened = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Choose files" }).click();
      const list = await opened;
      const accept = await page.locator("input[type=file]").getAttribute("accept");
      if (name === "an iPhone" && path !== "image-converter/") expect(accept, path).toBeNull(); else expect(accept!.split(","), path).toContain(asked);
      if (!path) await list.setFiles(file("clip.mkv"));
    }
    await expect(page.locator("form button[type=submit]")).toBeVisible({ timeout: 30_000 });
    await context.close();
  });
}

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

for (const { slug, heading, title, description } of [...PAGES, { slug: "privacy", heading: "Privacy", title: "", description: "" }, { slug: "", heading: "Less clicking. More converting.", title: "", description: "" }, { slug: "media-downloader", heading: "Open-source media downloader", title: "", description: "" }]) {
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

test("search engines can read every page without running anything", async ({ request }) => {
  const read = async (path: string) => (await request.get(path)).text();
  const home = "https://020zero.github.io/drop/";
  const listed = [...(await read("sitemap.xml")).matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url);
  expect(listed.sort()).toEqual([home, `${home}media-downloader/`, `${home}privacy/`, ...PAGES.map(({ slug }) => `${home}${slug}/`)].sort());
  const seen = { titles: new Set<string>(), descriptions: new Set<string>(), linked: new Set<string>() };
  for (const url of listed) {
    const html = await read(url.replace(home, ""));
    const only = (pattern: RegExp) => { const found = [...html.matchAll(pattern)].map((match) => match[1]); expect(found, `${url} ${pattern}`).toHaveLength(1); return found[0]; };
    seen.titles.add(only(/<title>([^<]+)<\/title>/g));
    seen.descriptions.add(only(/<meta name="description" content="([^"]+)"/g));
    expect(only(/<link rel="canonical" href="([^"]+)"/g)).toBe(url);
    only(/<h1[^>]*>([\s\S]+?)<\/h1>/g);
    for (const [, path] of html.matchAll(/<a [^>]*href="\/drop\/([^"#]*)"/g)) if (`${home}${path}` !== url) seen.linked.add(`${home}${path}`);
    if (url.endsWith("/privacy/")) continue;
    const data = JSON.parse(only(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/g));
    const part = (type: string) => data["@graph"].find((one: { "@type": string }) => one["@type"] === type);
    expect(part("WebApplication")).toMatchObject({ url, isAccessibleForFree: true, offers: { price: "0" } });
    expect(JSON.stringify(data)).not.toMatch(/aggregateRating|ratingValue|"review"/); // there are none, so none may be claimed
    if (url !== home) {
      const steps: { name: string; item: string }[] = part("BreadcrumbList").itemListElement;
      expect(steps[0]).toMatchObject({ name: "DROP", item: home });
      expect(steps.at(-1)!.item).toBe(url);
      for (const { item } of steps) expect(listed).toContain(item);
    }
  }
  expect(seen.titles.size).toBe(listed.length);
  expect(seen.descriptions.size).toBe(listed.length);
  expect(listed.filter((url) => !seen.linked.has(url))).toEqual([]);
  for (const url of seen.linked) if (!url.endsWith(".txt")) expect(listed).toContain(url);
  const missing = await request.get("nothing-here/");
  expect(missing.status()).toBe(404);
  expect(await missing.text()).toContain('name="robots" content="noindex"');
});

test("the copy for offline use holds what is needed and nothing else", async ({ page, context }) => {
  const kept = () => page.evaluate(async () => { const names = []; for (const cache of await caches.keys()) for (const { url } of await (await caches.open(cache)).keys()) names.push(url); return names; });
  const visit = async (aac: boolean, saveData: boolean) => {
    await page.addInitScript(([own, saving]) => {
      if (typeof AudioEncoder !== "undefined") { const ask = AudioEncoder.isConfigSupported.bind(AudioEncoder); AudioEncoder.isConfigSupported = async (config) => (config.codec.startsWith("mp4a") ? { supported: own, config } : ask(config)); }
      Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: saving } });
    }, [aac, saveData]);
    await page.goto("video-to-mp3/");
  };
  await visit(true, true);
  await page.waitForTimeout(2500);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0); // nothing extra while someone saves data
  // Pasting counts as using it. No field changes then, and nothing is dropped.
  await page.evaluate(async () => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([await (await fetch("../icon-192.png")).blob()], "pasted.png", { type: "image/png" }));
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));
  });
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  const files = await kept();
  expect(files.some((url) => url.includes("mp3-encoder"))).toBe(true);
  expect(files.filter((url) => /aac-encoder|\/engine\/|cyrillic|vietnamese|greek/.test(url))).toEqual([]);
  await context.clearCookies();
  await page.evaluate(async () => { for (const one of await navigator.serviceWorker.getRegistrations()) await one.unregister(); for (const name of await caches.keys()) await caches.delete(name); });
  await visit(false, false);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  expect((await kept()).some((url) => url.includes("aac-encoder"))).toBe(true); // there from the start, not later
});

test("unknown pages lead back", async ({ page }) => {
  await page.goto("nothing-here/");
  await page.getByRole("link", { name: "Go to the converter" }).click();
  await expect(page).toHaveURL(`${ORIGIN}/drop/`);
});
