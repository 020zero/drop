/* Keeps the website usable without internet. VERSION and FILES are filled in by site/build.mjs. */
const VERSION = "@VERSION@";
const FILES = ["@FILES@"];
if (location.search === "?aac") FILES.push("@AAC@"); // components/offline.tsx asks for it where the browser has no encoder of its own
const CACHE = `drop-${VERSION}`;
const ENGINE = "@ENGINE@"; // 32 MB, only kept once a file needed it

self.addEventListener("install", (event) => event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting())));

self.addEventListener("activate", (event) => event.waitUntil((async () => {
  // The previous version stays for tabs that still have it open. Older ones go.
  const old = (await caches.keys()).filter((name) => name.startsWith("drop-") && name !== CACHE && name !== ENGINE);
  await Promise.all([...old.filter((name) => name.startsWith("drop-engine-")), ...old.filter((name) => !name.startsWith("drop-engine-")).slice(0, -1)].map((name) => caches.delete(name)));
  await self.clients.claim();
})()));

const online = async (request) => {
  const response = await fetch(request);
  if (response.ok) { const copy = response.clone(); void caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined); }
  return response;
};

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // a DROP server behind the same address: live progress and finished files are nothing to keep
  // The engine is stored by lib/engine/browser/ffmpeg.ts once it is complete. Cancelling a conversion interrupts its download.
  if (url.pathname.includes("/engine/")) event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request)));
  // File names in here change with their content, so a stored copy is always right.
  else if (/\/(_next\/static|worker)\//.test(url.pathname)) event.respondWith(caches.match(request).then((hit) => hit ?? online(request)));
  // Pages come fresh when there is a connection.
  else event.respondWith(fetch(request).catch(async () => (await caches.match(request, { ignoreSearch: true })) ?? (request.mode === "navigate" ? caches.match(new URL("./", location).href) : undefined) ?? Response.error()));
});
