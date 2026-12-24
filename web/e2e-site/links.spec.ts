import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import { decodes, file, probe } from "./fixtures";

/*
 * Links, against imitations of the sites, so no test depends on somebody else's server. The answers have the shape that the
 * real interfaces gave in December 2026. What a real visit gives is checked by hand, see docs/WEBSITE.md.
 */

test.use({ serviceWorkers: "block" });

const OPEN = { "access-control-allow-origin": "*" };
const TYPES: Record<string, string> = { mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", flac: "audio/flac", jpg: "image/jpeg", png: "image/png" };
type Answer = string | object | ((route: Route) => unknown);
/** Answers like a site would: a name is one of our test files, an object is JSON. Returns every request, in order. */
async function site(context: BrowserContext, answers: Record<string, Answer>) {
  const asked: string[] = [];
  await context.route(/^https:\/\/(?!020zero)/, async (route) => {
    const url = decodeURIComponent(route.request().url());
    asked.push(url);
    const key = Object.keys(answers).sort((a, b) => b.length - a.length).find((start) => url.startsWith(`https://${start}`));
    const answer = key && answers[key];
    if (!answer) return route.fulfill({ status: 404, headers: OPEN, body: "" });
    if (typeof answer === "function") return answer(route);
    if (typeof answer === "object") return route.fulfill({ headers: OPEN, json: answer });
    return route.fulfill({ headers: OPEN, contentType: TYPES[answer.split(".").pop()!] ?? "application/octet-stream", body: readFileSync(file(answer)) });
  });
  return asked;
}
const paste = async (page: Page, link: string) => { await page.getByRole("textbox").first().fill(link); };
const ready = (page: Page) => expect(page.locator("form [aria-live] .meta").first()).toBeVisible({ timeout: 20_000 });
const pick = async (page: Page, name: string, option: string) => {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: new RegExp(`^${option}`) }).first().click();
};
const go = (page: Page) => page.locator("form button[type=submit]").click();
const queue = (page: Page) => page.getByRole("region", { name: /^Queue/ });
const save = async (page: Page, act: () => Promise<unknown> = () => go(page), /** The old message is still there for a moment. */ retrying = false) => {
  const failed = queue(page).locator("li .text-error").first();
  const saved = page.waitForEvent("download", { timeout: 45_000 });
  // Current Firefox saves some pictures and then shows them in a tab, which is not reported as a download.
  const shown = page.context().waitForEvent("page", { timeout: 45_000 }).then(async (tab) => { await tab.waitForURL(/^file:/); const path = fileURLToPath(tab.url()); await tab.close(); return { path: async () => path, suggestedFilename: () => basename(path) }; });
  const refused = failed.waitFor({ timeout: 45_000 }).then(async () => { throw new Error(await failed.innerText()); });
  for (const one of [saved, shown, refused]) one.catch(() => undefined);
  await act();
  const download = await Promise.race([saved, ...(retrying ? [] : [refused]), ...(page.context().browser()?.browserType().name() === "firefox" ? [shown] : [])]);
  return { name: download.suggestedFilename(), path: await download.path() };
};
const same = (path: string, name: string) => expect(readFileSync(path).equals(readFileSync(file(name)))).toBe(true);
const codecs = (path: string) => probe(path).streams.filter((s) => !s.disposition.attached_pic).map((s) => s.codec_name);
/** Unpacks with Python, because a ZIP is only right if somebody else can open it. */
const unzip = (path: string) => {
  const to = mkdtempSync(join(tmpdir(), "drop-zip-"));
  const code = "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; z.extractall(sys.argv[2])";
  try { execFileSync("python3", ["-c", code, path, to]); } catch { execFileSync("python", ["-c", code, path, to]); }
  return readdirSync(to).sort().map((name) => ({ name, path: join(to, name) }));
};

const media = (type: string, name: string, meta: object = {}, description: string | null = null) => ({ type, url: `https://files.example/${name}`, preview_url: "https://files.example/plain.jpg", description, meta: { original: meta } });
const POST = "https://social.example/@anna/112233445566778899";
const post = (...attachments: object[]) => ({ "social.example/api/v1/statuses/112233445566778899": { content: "<p>Holiday &amp; sea<br>day two</p>", account: { display_name: "Anna", acct: "anna" }, media_attachments: attachments }, "files.example/clip.mp4": "clip.mp4", "files.example/plain.jpg": "plain.jpg", "files.example/photo.png": "photo.png", "files.example/song.mp3": "song.mp3", "files.example/colours.mp4": "colours.mp4" });

test("a post with one video is saved exactly as the site has it @every", async ({ page, context }) => {
  const asked = await site(context, post(media("video", "clip.mp4", { width: 1280, height: 720, duration: 6, frame_rate: "25/1" })));
  await page.goto("");
  await paste(page, POST);
  await ready(page);
  await expect(page.locator("form")).toContainText("Holiday & sea day two");
  await expect(page.locator("form")).toContainText(/Anna\s*Mastodon\s*0:06\s*720p/);
  const { name, path } = await save(page);
  expect(name).toBe("Holiday & sea day two.mp4");
  same(path, "clip.mp4");
  expect(asked.filter((url) => url.endsWith("clip.mp4"))).toHaveLength(1);
});

test("the sound of a linked video becomes an MP3 with title, name and cover @every", async ({ page, context }) => {
  await site(context, post(media("video", "clip.mp4", { width: 1280, height: 720, duration: 6 })));
  await page.goto("");
  await paste(page, POST);
  await ready(page);
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  const { path } = await save(page);
  expect(codecs(path)).toEqual(["mp3"]);
  expect(decodes(path)).toBe("");
  const { format, streams } = probe(path) as unknown as { format: { duration: string; tags: Record<string, string> }; streams: { codec_type: string }[] };
  expect(Number(format.duration)).toBeCloseTo(6, 0);
  expect(format.tags).toMatchObject({ title: "Holiday & sea day two", artist: "Anna" });
  expect(streams.some((s) => s.codec_type === "video")).toBe(true); // the cover
});

test("a post with several files arrives as one ZIP, each file as it was @every", async ({ page, context }) => {
  await site(context, post(media("image", "plain.jpg", { width: 1200, height: 800 }, "The beach"), media("video", "clip.mp4", { width: 1280, height: 720, duration: 6 }), media("image", "photo.png", { width: 1200, height: 800 })));
  await page.goto("");
  await paste(page, POST);
  await expect(page.locator("form")).toContainText("3 of 3 selected", { timeout: 20_000 });
  await expect(page.getByLabel("Save every item as it is")).toBeChecked();
  const { name, path } = await save(page);
  expect(name).toBe("Holiday & sea day two.zip");
  const files = unzip(path);
  expect(files.map((f) => f.name)).toEqual(["Holiday & sea day two - 01.jpg", "Holiday & sea day two - 02.mp4", "Holiday & sea day two - 03.png"]);
  ["plain.jpg", "clip.mp4", "photo.png"].forEach((source, i) => same(files[i].path, source));
});

test("only the chosen pictures of a collection, as PNG", async ({ page, context }) => {
  await site(context, post(media("image", "plain.jpg", { width: 1200, height: 800 }, "Beach"), media("image", "photo.png", { width: 1200, height: 800 }, "Harbour"), media("image", "photo.png?2", { width: 1200, height: 800 }, "Boat")));
  await page.goto("");
  await paste(page, POST);
  await expect(page.locator("form")).toContainText("3 of 3 selected", { timeout: 20_000 });
  await page.getByTitle("Harbour").click();
  await page.getByRole("button", { name: "Image", exact: true }).click();
  await pick(page, "Format", "PNG");
  const { path } = await save(page);
  const files = unzip(path);
  expect(files).toHaveLength(2);
  for (const f of files) expect(probe(f.path).streams[0]).toMatchObject({ codec_name: "png", width: 1200, height: 800 });
});

const VIDEO = "https://tube.example/w/9ucZrgZX4ncGemEhEuDhu6";
const copy = (height: number, name: string, more: object = {}) => ({ id: height, resolution: { id: height, label: `${height}p` }, width: Math.round(height * 16 / 9), height, fps: height ? 25 : 0, size: statSync(file(name)).size, hasAudio: true, hasVideo: height > 0, fileUrl: `https://tube.example/static/${name}`, ...more });
const tube = (video: object = {}) => ({
  "tube.example/api/v1/videos/": { uuid: "u-u-i-d", name: "Making of", duration: 6, downloadEnabled: true, channel: { displayName: "Studio" }, previewPath: "/preview.jpg", files: [], streamingPlaylists: [{ files: [copy(720, "clip.mp4"), copy(240, "colours.mp4"), copy(0, "sound.m4a")] }], ...video },
  "tube.example/preview.jpg": "plain.jpg", "tube.example/static/clip.mp4": "clip.mp4", "tube.example/static/colours.mp4": "colours.mp4", "tube.example/static/sound.m4a": "sound.m4a",
});

test("the quality menu lists what the server has, and only the chosen version is fetched @every", async ({ page, context }) => {
  const asked = await site(context, tube());
  await page.goto("");
  await paste(page, VIDEO);
  await ready(page);
  await page.getByRole("combobox", { name: "Quality", exact: true }).click();
  await expect(page.getByRole("option")).toHaveText([/^Best available\s*720p/, /^720p/, /^240p/]);
  await page.getByRole("option", { name: /^240p/ }).click();
  const { name, path } = await save(page);
  expect(name).toBe("Making of.mp4");
  same(path, "colours.mp4");
  expect(asked.filter((url) => url.includes("/static/"))).toEqual(["https://tube.example/static/colours.mp4"]);
});

test("audio comes from the sound track alone, without fetching the video", async ({ page, context }) => {
  const asked = await site(context, tube());
  await page.goto("");
  await paste(page, VIDEO);
  await ready(page);
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  const { path } = await save(page);
  expect(codecs(path)).toEqual(["mp3"]);
  expect(asked.filter((url) => url.includes("/static/"))).toEqual(["https://tube.example/static/sound.m4a"]);
});

test("the thumbnail of a video", async ({ page, context }) => {
  const asked = await site(context, tube());
  await page.goto("");
  await paste(page, VIDEO);
  await ready(page);
  await page.getByRole("button", { name: "Image", exact: true }).click();
  const { name, path } = await save(page);
  expect(name).toBe("Making of.jpg");
  same(path, "plain.jpg");
  expect(asked.some((url) => url.includes("/static/"))).toBe(false);
});

test("a frame of a linked video", async ({ page, context }) => {
  await site(context, { ...tube(), "tube.example/static/clip.mp4": "colours.mp4" });
  await page.goto("");
  await paste(page, VIDEO);
  await ready(page);
  await page.getByRole("button", { name: "Image", exact: true }).click();
  await page.getByText("Video frame").click();
  await page.getByLabel("Frame time").fill("1.5");
  await pick(page, "Format", "PNG");
  const { path } = await save(page);
  expect(probe(path).streams[0]).toMatchObject({ codec_name: "png", width: 320, height: 240 });
});

test("sound and picture that a server keeps apart are joined by it", async ({ page, context }) => {
  const asked = await site(context, { ...tube({ streamingPlaylists: [{ files: [copy(720, "clip.mp4", { hasAudio: false }), copy(0, "sound.m4a")] }] }), "tube.example/download/videos/generate/": "clip.mp4" });
  await page.goto("");
  await paste(page, VIDEO);
  await ready(page);
  const { path } = await save(page);
  expect(codecs(path)).toEqual(["h264", "aac"]);
  expect(asked.at(-1)).toBe("https://tube.example/download/videos/generate/u-u-i-d?videoFileIds=720&videoFileIds=0");
});

test("a video is trimmed and made smaller after it was fetched", async ({ page, context }) => {
  await site(context, tube());
  await page.goto("");
  await paste(page, VIDEO);
  await ready(page);
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByLabel("Start time").fill("0:01");
  await page.getByLabel("End time").fill("0:03");
  const { path } = await save(page);
  expect(Number(probe(path).format.duration)).toBeCloseTo(2, 0);
  expect(decodes(path)).toBe("");
});

const archive = (files: object[], metadata: object = {}) => ({ "archive.org/metadata/a-concert": { metadata: { title: "A concert", creator: ["The Band"], mediatype: "etree", collection: ["etree"], ...metadata }, files } });
const track = (n: number, title: string, format: string, ext: string, name: string) => ({ name: `d1t0${n}.${ext}`, source: ext === "flac" ? "original" : "derivative", ...(ext === "flac" ? {} : { original: `d1t0${n}.flac` }), format, size: String(statSync(file(name)).size), length: "5", title });

test("an album from the Internet Archive uses the MP3s that are already there", async ({ page, context }) => {
  const asked = await site(context, {
    ...archive([track(1, "Opening", "Flac", "flac", "deep.flac"), track(1, "Opening", "VBR MP3", "mp3", "song.mp3"), track(2, "Encore", "Flac", "flac", "deep.flac"), track(2, "Encore", "VBR MP3", "mp3", "song.mp3"), { name: "notes.txt", source: "original", format: "Text" }, { name: "d1t01.png", source: "derivative", original: "d1t01.flac", format: "Spectrogram" }]),
    "archive.org/cors/a-concert/d1t01.mp3": "song.mp3", "archive.org/cors/a-concert/d1t02.mp3": "song.mp3", "archive.org/cors/a-concert/d1t01.flac": "deep.flac", "archive.org/cors/a-concert/d1t02.flac": "deep.flac",
  });
  await page.goto("");
  await paste(page, "https://archive.org/details/a-concert");
  await expect(page.locator("form")).toContainText("2 of 2 selected", { timeout: 20_000 });
  const asMp3 = statSync(file("song.mp3")).size / 125 / 5 >= 160; // a poorer one would be made from the original
  const { path } = await save(page);
  const files = unzip(path);
  expect(files.map((f) => f.name.replace(/\.\w+$/, ""))).toEqual(["A concert - 01 Opening", "A concert - 02 Encore"]);
  for (const f of files) { expect(codecs(f.path)).toEqual(["mp3"]); expect(decodes(f.path)).toBe(""); }
  expect(asked.filter((url) => url.endsWith(asMp3 ? ".mp3" : ".flac"))).toHaveLength(2);
  // The same post again, now without loss.
  await paste(page, "https://archive.org/details/a-concert");
  await expect(page.locator("form")).toContainText("2 of 2 selected");
  await pick(page, "Format", "Original audio");
  const again = unzip((await save(page)).path);
  again.forEach((f) => same(f.path, "deep.flac"));
});

test("borrowed and streaming items of the Internet Archive are refused", async ({ page, context }) => {
  await site(context, archive([track(1, "Opening", "Flac", "flac", "deep.flac")], { collection: ["etree", "stream_only"] }));
  await page.goto("");
  await paste(page, "https://archive.org/details/a-concert");
  await expect(page.locator("form [role=alert]")).toContainText("does not offer it for download");
  await expect(page.getByText("DROP app")).toHaveCount(0);
  await expect(page.locator("form button[type=submit]")).toHaveCount(0);
});

test("a category on Wikimedia Commons, and a file that is too large for a browser", async ({ page, context }) => {
  const info = (name: string, type: string, more: object) => ({ title: `File:${name}`, videoinfo: [{ url: `https://upload.wikimedia.org/${name}?utm_source=x`, thumburl: "https://thumb.wikimedia.org/320px-a.jpg", mediatype: type, mime: "", size: 1000, ...more }] });
  await site(context, {
    "commons.wikimedia.org/w/api.php?action=query&prop=videoinfo&viprop=url|size|mime|mediatype|derivatives|extmetadata&viextmetadatafilter=Artist&viurlwidth=320&format=json&formatversion=2&origin=*&generator": { continue: { gcmcontinue: "x" }, query: { pages: [info("One.jpg", "BITMAP", { width: 1200, height: 800 }), info("Plan.svg", "DRAWING", {}), info("Two.png", "BITMAP", { width: 1200, height: 800 })] } },
    "commons.wikimedia.org/w/api.php": { query: { pages: [info("Film.webm", "VIDEO", { width: 3840, height: 2160, duration: 600, size: 3e9, derivatives: [{ src: "https://upload.wikimedia.org/list.mpd", type: "application/dash+xml", transcodekey: "x" }, { src: "https://upload.wikimedia.org/Film.480p.webm", type: 'video/webm; codecs="vp9, opus"', transcodekey: "480p.vp9.webm", width: 854, height: 480 }] })] } },
    "upload.wikimedia.org/One.jpg": "plain.jpg", "upload.wikimedia.org/Two.png": "photo.png", "thumb.wikimedia.org": "plain.jpg", "upload.wikimedia.org/Film.480p.webm": "clip.webm",
  });
  await page.goto("");
  await paste(page, "https://commons.wikimedia.org/wiki/Category:Seaside");
  await expect(page.locator("form")).toContainText("2 of 2 selected", { timeout: 20_000 });
  await expect(page.locator("form")).toContainText("Only the first 3 files");
  const files = unzip((await save(page)).path);
  same(files[0].path, "plain.jpg");
  same(files[1].path, "photo.png");
  await paste(page, "https://commons.wikimedia.org/wiki/File:Film.webm");
  await expect(page.locator("form")).toContainText("The 2160p version has 2.8 GB, which is too large for a browser.", { timeout: 20_000 });
  await pick(page, "Format", "WEBM");
  const film = await save(page);
  same(film.path, "clip.webm");
});

const sky = (post: object) => ({
  "public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle": { did: "did:plc:abc" }, "plc.directory/did:plc:abc": { service: [{ id: "#atproto_pds", serviceEndpoint: "https://home.example" }] },
  "public.api.bsky.app/xrpc/app.bsky.feed.getPosts": { posts: [{ author: { handle: "ben.example", displayName: "Ben" }, ...post }] }, "home.example/xrpc/com.atproto.sync.getBlob": "clip.mp4",
});

test("a video on Bluesky, whose length is read from the file", async ({ page, context }) => {
  await site(context, sky({ record: { text: "New reel", embed: { $type: "app.bsky.embed.video", video: { ref: { $link: "cid1" }, mimeType: "video/mp4", size: statSync(file("clip.mp4")).size }, aspectRatio: { width: 1280, height: 720 } } }, embed: { thumbnail: "https://home.example/still.jpg" } }));
  await page.goto("");
  await paste(page, "https://bsky.app/profile/ben.example/post/3abc");
  await ready(page);
  await expect(page.locator("form")).toContainText(/Ben\s*Bluesky\s*0:06\s*720p/);
  await pick(page, "Quality", "480p"); // made here, because the site has a single version
  const { path } = await save(page);
  expect(probe(path).streams.find((s) => s.codec_type === "video")).toMatchObject({ codec_name: "h264", height: 480 });
});

test("a wish to be seen by signed-in people only is respected", async ({ page, context }) => {
  const asked = await site(context, sky({ author: { handle: "ben.example", labels: [{ val: "!no-unauthenticated" }] }, record: { text: "x", embed: {} } }));
  await page.goto("");
  await paste(page, "https://bsky.app/profile/ben.example/post/3abc");
  await expect(page.locator("form [role=alert]")).toContainText("only shows this post to people who are signed in");
  expect(asked.some((url) => url.includes("getBlob"))).toBe(false);
});

// -- links to files, and answers that cannot be trusted ----------------------------------

test("a link to a file, converted @every", async ({ page, context }) => {
  await site(context, { "cdn.example/": "song.mp3" });
  await page.goto("audio-converter/");
  await paste(page, "http://cdn.example/sounds/My%20song.mp3?token=1");
  await ready(page);
  await pick(page, "Format", "WAV");
  const { path } = await save(page);
  expect(codecs(path)[0]).toMatch(/^pcm_/);
  expect(Number(probe(path).format.duration)).toBeCloseTo(5, 0);
});

const html = (route: Route) => route.fulfill({ headers: OPEN, contentType: "video/mp4", body: `<!doctype html><script>alert(1)</script>${"x".repeat(900)}` });
test("a web page dressed up as a video is never saved", async ({ page, context }) => {
  await site(context, { "cdn.example/": html });
  await page.goto("");
  await paste(page, "https://cdn.example/film.mp4");
  await expect(page.locator("form [role=alert]")).toContainText("does not lead to a video, sound or picture");
  await context.unroute(/^https:\/\/(?!020zero)/);
  await site(context, { ...post(media("video", "clip.mp4", { width: 1280, height: 720, duration: 6 })), "files.example/clip.mp4": html });
  await paste(page, POST);
  await ready(page);
  await go(page);
  await expect(queue(page)).toContainText("did not send a video, sound or picture");
  await expect(page.getByRole("link", { name: /^Save/ })).toHaveCount(0);
});

test("a file keeps the name of what it really is", async ({ page, context }) => {
  await site(context, { "cdn.example/": (route) => route.fulfill({ headers: OPEN, contentType: "application/octet-stream", body: readFileSync(file("photo.png")) }) });
  await page.goto("");
  await paste(page, "https://cdn.example/setup.exe");
  await ready(page);
  expect((await save(page)).name).toBe("setup.png");
});

test("addresses in an answer cannot point into the home network", async ({ page, context }) => {
  const asked = await site(context, { ...post({ type: "video", url: "https://192.168.1.1/admin.mp4", meta: {} }) });
  await page.goto("");
  for (const link of ["https://192.168.1.1/a.mp4", "https://2130706433/a.mp4", "http://[::1]/a.mp4", "http://router.local/a.mp4", "https://me:pw@files.example/clip.mp4"]) {
    await paste(page, link);
    await expect(page.locator("form [role=alert]")).toContainText(/private network|Only ordinary web links/);
  }
  await paste(page, POST);
  await expect(page.locator("form [role=alert]")).toContainText("no video, sound or pictures");
  expect(asked.every((url) => url.startsWith("https://social.example/"))).toBe(true);
});

test("a file that announces too much is refused before it is fetched", async ({ page, context }) => {
  await site(context, tube({ streamingPlaylists: [], files: [copy(720, "clip.mp4", { size: 5e9 })] }));
  await page.goto("");
  await paste(page, VIDEO);
  await ready(page);
  await go(page);
  await expect(queue(page)).toContainText("larger than the 2.0 GB");
});

test("an address that ran out is renewed", async ({ page, context }) => {
  let asked = 0;
  let old = 0;
  const { "social.example/api/v1/statuses/112233445566778899": answer, ...rest } = post();
  await site(context, { ...rest,
    "social.example/api/v1/statuses/112233445566778899": (route) => route.fulfill({ headers: OPEN, json: { ...(answer as object), media_attachments: [{ ...media("video", "clip.mp4", { width: 1280, height: 720, duration: 6 }), url: `https://files.example/${asked++ ? "new" : "old"}.mp4` }] } }),
    "files.example/old.mp4": (route) => { old += 1; return route.fulfill({ status: 403, headers: OPEN, body: "expired" }); }, "files.example/new.mp4": "clip.mp4" });
  await page.goto("");
  await paste(page, POST);
  await ready(page);
  await page.waitForTimeout(5200); // the site is not asked again at once
  same((await save(page)).path, "clip.mp4");
  expect([asked, old]).toEqual([2, 1]);
});

test("a list that changed meanwhile never swaps what was chosen", async ({ page, context }) => {
  const entry = (name: string) => ({ title: `File:${name}`, videoinfo: [{ url: `https://upload.wikimedia.org/${name}`, thumburl: "https://upload.wikimedia.org/thumb.jpg", mime: "image/png", mediatype: "BITMAP", size: 1000, width: 1200, height: 800 }] });
  let list = ["A.png", "B.png", "C.png"];
  let shut = true;
  const asked = await site(context, {
    "commons.wikimedia.org/w/api.php": (route) => route.fulfill({ headers: OPEN, json: { query: { pages: list.map(entry) } } }),
    "upload.wikimedia.org/": "photo.png", "upload.wikimedia.org/thumb.jpg": "plain.jpg",
    "upload.wikimedia.org/B.png": (route) => shut ? route.fulfill({ status: 403, headers: OPEN, body: "expired" }) : route.fulfill({ headers: OPEN, contentType: "image/png", body: readFileSync(file("photo.png")) }),
  });
  await page.goto("");
  await paste(page, "https://commons.wikimedia.org/wiki/Category:Ships");
  await expect(page.locator("form")).toContainText("3 of 3 selected", { timeout: 20_000 });
  await page.getByTitle("A", { exact: true }).click();
  await page.getByTitle("C", { exact: true }).click();
  await page.waitForTimeout(5200);
  asked.length = 0;
  list = ["B.png", "C.png", "D.png"];
  await go(page);
  await expect(queue(page).getByRole("button", { name: /^Retry/ })).toBeVisible({ timeout: 20_000 });
  shut = false;
  await save(page, () => queue(page).getByRole("button", { name: /^Retry/ }).click(), true);
  const files = asked.filter((url) => /upload.*\/[A-D]\.png$/.test(url));
  expect(files.length).toBeGreaterThan(1);
  expect(files.every((url) => url.endsWith("/B.png"))).toBe(true);
});

test("a real GIF in a mixed post is saved as it is", async ({ page, context }) => {
  const answers = post(media("image", "plain.jpg", { width: 1200, height: 800 }), media("image", "loop.gif", { width: 200, height: 120 }));
  await site(context, { ...answers, "files.example/loop.gif": "loop.gif" });
  await page.goto("");
  await paste(page, POST);
  await expect(page.locator("form")).toContainText("2 of 2 selected", { timeout: 20_000 });
  await expect(page.getByLabel("Save every item as it is")).toBeChecked();
  const files = unzip((await save(page)).path);
  expect(files.map((f) => f.name.slice(-6))).toEqual(["01.jpg", "02.gif"]);
  same(files[1].path, "loop.gif");
});

test("a recording keeps its own title when its volume is evened out", async ({ page, context }) => {
  await site(context, { ...post({ ...media("audio", "tagged.mp3", { duration: 5 }), preview_url: "https://files.example/cover.webp" }), "files.example/tagged.mp3": "tagged.mp3", "files.example/cover.webp": "photo.webp" });
  await page.goto("");
  await paste(page, POST);
  await ready(page);
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByLabel(/^Even/).check();
  const tags = (path: string) => (probe(path) as unknown as { format: { tags: Record<string, string> } }).format.tags;
  expect(tags((await save(page)).path)).toMatchObject({ title: "A Test Song", artist: "Someone" });
});

test("a WEBP picture becomes a cover that players understand @every", async ({ page, context }) => {
  test.skip(!existsSync(file("photo.webp")), "this FFmpeg cannot write WEBP");
  await site(context, { ...post({ ...media("audio", "song.mp3", { duration: 5 }), preview_url: "https://files.example/cover.webp" }), "files.example/cover.webp": "photo.webp" });
  await page.goto("");
  await paste(page, POST);
  await ready(page);
  await pick(page, "Format", "M4A");
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByLabel(/^Even/).check();
  const cover = probe((await save(page)).path).streams.find((s) => s.disposition.attached_pic);
  expect(cover?.codec_name).toBe("mjpeg");
});

// -- the queue --------------------------------------------------------------------------

test("a broken connection says so, and Retry finishes the job @every", async ({ page, context }) => {
  let broken = true;
  const { "files.example/clip.mp4": _, ...rest } = post(media("video", "clip.mp4", { width: 1280, height: 720, duration: 6 }));
  await site(context, { ...rest, "files.example/clip.mp4": (route) => broken ? route.abort("connectionreset") : route.fulfill({ headers: OPEN, contentType: "video/mp4", body: readFileSync(file("clip.mp4")) }) });
  await page.goto("");
  await paste(page, POST);
  await ready(page);
  await go(page);
  await expect(queue(page)).toContainText("files.example could not be reached");
  broken = false;
  same((await save(page, () => page.getByRole("button", { name: /^Retry/ }).click(), true)).path, "clip.mp4");
});

test("three downloads at once, the rest waits, and Cancel frees its place at once", async ({ page, context }) => {
  const waiting: (() => void)[] = [];
  const asked = await site(context, { "cdn.example/": async (route) => {
    // The first look at a file is answered. The download itself waits to be let through.
    if (seen.has(route.request().url())) await new Promise<void>((go) => waiting.push(go));
    seen.add(route.request().url());
    await route.fulfill({ headers: OPEN, contentType: "audio/mpeg", body: readFileSync(file("song.mp3")) }).catch(() => undefined);
  } });
  const seen = new Set<string>();
  await page.goto("");
  await paste(page, [1, 2, 3, 4, 5].map((n) => `https://cdn.example/${n}.mp3`).join("\n"));
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  await go(page);
  await expect.poll(() => waiting.length).toBe(3);
  await page.waitForTimeout(400);
  expect(waiting).toHaveLength(3);
  await expect(page.getByText("Waiting", { exact: true })).toHaveCount(2);
  await page.getByRole("button", { name: /^Cancel/ }).last().click(); // the oldest
  await expect(page.getByText("Cancelled")).toHaveCount(1);
  await expect.poll(() => waiting.length).toBe(4);
  for (const done of waiting) done();
  await expect.poll(() => waiting.length).toBe(5);
  waiting.at(-1)!();
  await expect(page.getByRole("link", { name: /^Save / })).toHaveCount(4, { timeout: 20_000 });
  await page.getByRole("button", { name: /^Retry/ }).click();
  await expect.poll(() => waiting.length).toBe(6);
  waiting.at(-1)!();
  await expect(page.getByRole("link", { name: /^Save / })).toHaveCount(5, { timeout: 20_000 });
  expect(asked.every((url) => url.startsWith("https://cdn.example/"))).toBe(true);
});

test("switching quickly between the categories asks for nothing, and the last choice counts @every", async ({ page, context }) => {
  const asked = await site(context, tube());
  await page.goto("");
  await paste(page, VIDEO);
  await ready(page);
  const before = asked.length;
  for (let i = 0; i < 10; i++) for (const mode of ["Audio", "Image", "Video"]) await page.getByRole("button", { name: mode, exact: true }).click({ delay: 0 });
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  await expect(page.getByRole("button", { name: "Audio", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(asked).toHaveLength(before);
  expect(codecs((await save(page)).path)).toEqual(["mp3"]);
});

test("a new link replaces one that is still being read", async ({ page, context }) => {
  await site(context, { ...tube(), "slow.example/": () => new Promise(() => undefined) });
  await page.goto("");
  await paste(page, "https://slow.example/a.mp4");
  await expect(page.getByText("Reading link").first()).toBeVisible();
  await paste(page, VIDEO);
  await ready(page);
  await expect(page.locator("form")).toContainText("Making of");
});

test("the same link again, or a space after it, keeps the preview", async ({ page, context }) => {
  await site(context, tube());
  await page.goto("");
  await paste(page, VIDEO);
  await ready(page);
  await paste(page, `${VIDEO} `);
  await page.waitForTimeout(500);
  await ready(page);
  await page.evaluate((link) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", link);
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));
  }, VIDEO);
  await page.waitForTimeout(500);
  await ready(page);
  await expect(page.locator("form")).toContainText("Making of");
});

// -- sites that need the app ----------------------------------------------------------------

for (const [name, link] of [["YouTube", "https://youtu.be/abc123"], ["YouTube", "https://www.youtube.com./watch?v=abc123"], ["Instagram", "https://www.instagram.com/p/abc/"], ["Facebook", "https://www.facebook.com/watch?v=1"], ["TikTok", "https://www.tiktok.com/@a/video/1"], ["Pinterest", "https://www.pinterest.co.uk/pin/1/"]]) {
  test(`${name} is answered at once, without a request (${new URL(link).host})`, async ({ page, context }) => {
    const asked = await site(context, {});
    await page.goto("");
    await paste(page, link);
    await expect(page.getByText(`${name} links need the DROP app`)).toBeVisible({ timeout: 1000 });
    await expect(page.getByRole("link", { name: "Get DROP for Windows" })).toHaveAttribute("href", "https://github.com/020zero/drop/releases/latest");
    await expect(page.locator("form button[type=submit]")).toHaveCount(0);
    await page.getByRole("textbox").press("Enter");
    await expect(queue(page)).toHaveCount(0);
    expect(asked).toEqual([]);
  });
}

test("a page without media points to the app, a site that shuts everyone out does not", async ({ page, context }) => {
  const asked = await site(context, { "news.example/": (route) => route.fulfill({ headers: OPEN, contentType: "text/html", body: "<html></html>" }) });
  await page.goto("");
  await paste(page, "https://news.example/story");
  await expect(page.getByText("This link needs the DROP app")).toBeVisible();
  await paste(page, "https://vimeo.com/12345");
  await expect(page.locator("form [role=alert]")).toContainText("Vimeo does not let DROP read its media.");
  await expect(page.getByText("DROP app")).toHaveCount(0);
  expect(asked.some((url) => url.includes("vimeo"))).toBe(false);
});

test("a mixed list downloads what it can and marks the rest", async ({ page, context }) => {
  await site(context, { "cdn.example/": "song.mp3" });
  await page.goto("");
  await paste(page, "https://cdn.example/a.mp3\nhttps://youtu.be/abc123");
  await expect(page.getByRole("link", { name: "Needs the app" })).toHaveCount(1);
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  const { name, path } = await save(page);
  expect(name).toBe("a.mp3");
  expect(decodes(path)).toBe("");
  await expect(page.getByRole("textbox")).toHaveValue("https://youtu.be/abc123"); // not lost
  await expect(page.getByText("YouTube links need the DROP app")).toBeVisible();
});

test("nothing personal is sent along", async ({ page, context }) => {
  const sent: Record<string, string>[] = [];
  await site(context, post(media("image", "plain.jpg", { width: 1200, height: 800 })));
  context.on("request", (request) => { if (/example/.test(request.url())) void request.allHeaders().then((headers) => sent.push(headers)); });
  await page.goto("");
  await paste(page, POST);
  await ready(page);
  same((await save(page)).path, "plain.jpg");
  expect(sent.length).toBeGreaterThan(1);
  for (const headers of sent) { expect(headers.referer).toBeUndefined(); expect(headers.cookie).toBeUndefined(); }
});

test("fits a narrow phone", async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await site(context, { ...post(media("image", "plain.jpg", { width: 1200, height: 800 }), media("video", "clip.mp4", { width: 1280, height: 720, duration: 6 })), ...tube() });
  await page.goto("");
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await paste(page, POST);
  await expect(page.locator("form")).toContainText("2 of 2 selected", { timeout: 20_000 });
  await fits();
  await paste(page, VIDEO);
  await ready(page);
  await page.getByRole("button", { name: "More options" }).click();
  await fits();
  await go(page);
  await expect(page.getByRole("link", { name: /^Save / })).toBeVisible({ timeout: 20_000 });
  await fits();
  await paste(page, "https://youtu.be/abc123\nhttps://cdn.example/a-very-long-address-that-does-not-break-anywhere-at-all/because-it-is-one-word.mp3");
  await expect(page.getByText("Needs the app")).toBeVisible();
  await fits();
});
