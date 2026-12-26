/*
 * Builds the website into web/out-web: npm run build:site
 * DROP_SITE_BASE is the folder it is served from, "/drop" on GitHub Pages and "" on a domain of its own, as with a server.
 */
import { build } from "esbuild";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const WEB = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(WEB, "out-web");
const BASE = process.env.DROP_SITE_BASE ?? (process.env.NEXT_PUBLIC_DROP_API ? "" : "/drop");
const SITE = process.env.NEXT_PUBLIC_DROP_SITE || "https://020zero.github.io";
const CORE = join(WEB, "node_modules/@ffmpeg/core");

/*
 * The worker is bundled on its own. Next.js starts workers through a loader that reads its settings from the address,
 * and those get lost when the script comes from the offline copy. The encoders become files that load when needed.
 */
const hash = (data) => createHash("sha256").update(data);
const ENGINE = `drop-engine-${hash(readFileSync(join(CORE, "dist/esm/ffmpeg-core.wasm"))).digest("hex").slice(0, 12)}`;
const variables = { NEXT_PUBLIC_DROP_ENGINE: ENGINE, NEXT_PUBLIC_DROP_BASE: BASE, NEXT_PUBLIC_DROP_CORE_SIZE: String(statSync(join(CORE, "dist/esm/ffmpeg-core.wasm")).size) };
const { metafile } = await build({
  absWorkingDir: WEB, entryPoints: ["lib/engine/browser/worker.ts"], bundle: true, splitting: true, format: "esm", target: "es2022", minify: true, metafile: true, write: true, legalComments: "eof",
  outdir: "node_modules/.cache/drop-worker", entryNames: "[name]-[hash]", chunkNames: "[name]-[hash]", external: ["node:*"],
  define: Object.fromEntries(Object.entries(variables).map(([name, value]) => [`process.env.${name}`, JSON.stringify(value)])),
});
const parts = Object.entries(metafile.outputs);
const worker = parts.find(([, output]) => output.entryPoint?.endsWith("worker.ts"))[0].split("/").pop();
const aac = parts.find(([path]) => path.includes("aac-encoder"))[0].split("/").pop();

rmSync(OUT, { recursive: true, force: true });
execSync("npx next build", { cwd: WEB, stdio: "inherit", env: { ...process.env, NEXT_PUBLIC_DROP_WEB: "1", NEXT_PUBLIC_DROP_BASE: BASE, NEXT_PUBLIC_DROP_WORKER: `${BASE}/worker/${worker}`, DROP_OUT_DIR: "out-web", NEXT_TELEMETRY_DISABLED: "1" } });

const files = () => readdirSync(OUT, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => relative(OUT, join(entry.parentPath, entry.name)).replaceAll("\\", "/"));
const text = (name) => readFileSync(join(OUT, name), "utf8");

// On Windows, Next.js writes __next.x/__PAGE__.txt but asks for __next.x.__PAGE__.txt.
for (const name of files().filter((name) => /__next\.[^/]+\/__PAGE__\.txt$/.test(name))) {
  renameSync(join(OUT, name), join(OUT, name.replace("/__PAGE__", ".__PAGE__")));
  rmSync(dirname(join(OUT, name)), { recursive: true });
}

mkdirSync(join(OUT, "worker"));
for (const [path] of parts) cpSync(join(WEB, path), join(OUT, "worker", path.split("/").pop()));

// The fallback converter.
mkdirSync(join(OUT, "engine"));
for (const name of ["ffmpeg-core.js", "ffmpeg-core.wasm"]) cpSync(join(CORE, "dist/esm", name), join(OUT, "engine", name));
for (const name of ["social.png", "icon-180.png", "icon-192.png", "icon-512.png"]) cpSync(join(WEB, "site", name), join(OUT, name));

/*
 * GitHub Pages cannot send security headers, so the policy sits in the page. connect-src is the important part:
 * the page can only talk to its own address, and that only serves files.
 */
const server = process.env.NEXT_PUBLIC_DROP_API; // "same" for one behind the same address
const api = server && server !== "same" ? ` ${new URL(server).origin}` : "";
const pages = files().filter((name) => name.endsWith(".html"));
for (const name of pages) {
  const html = text(name);
  const scripts = [...html.matchAll(/<script(?![^>]*\ssrc=)(?![^>]*ld\+json)[^>]*>([\s\S]*?)<\/script>/g)].map(([, code]) => `'sha256-${hash(code).digest("base64")}'`);
  const policy = `default-src 'self'; script-src 'self' ${[...new Set(scripts)].join(" ")}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:${api}; media-src blob:; font-src 'self'; connect-src 'self'${api}; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'`;
  // The policy only covers what comes after it. The character set has to come first, and only once.
  if (!html.includes('<head><meta charSet="utf-8"/>')) throw new Error(`${name} has an unexpected head`);
  writeFileSync(join(OUT, name), html.replace('<head><meta charSet="utf-8"/>', `<head><meta charset="utf-8"/><meta http-equiv="Content-Security-Policy" content="${policy}"/><meta name="referrer" content="no-referrer"/>`));
}

// The day a page last changed is not known here, so the sitemap leaves it out instead of guessing.
const indexed = pages.filter((name) => name.endsWith("index.html") && !name.startsWith("404") && !name.startsWith("_not-found")).map((name) => name.replace(/index\.html$/, "")).sort();
writeFileSync(join(OUT, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${indexed.map((path) => `  <url><loc>${SITE}${BASE}/${path}</loc></url>`).join("\n")}\n</urlset>\n`);
writeFileSync(join(OUT, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${SITE}${BASE}/sitemap.xml\n`);
writeFileSync(join(OUT, "manifest.webmanifest"), JSON.stringify({
  name: "DROP media converter", short_name: "DROP", description: "Convert, compress and trim media on your own device.", start_url: `${BASE}/`, scope: `${BASE}/`, display: "standalone",
  background_color: "#0c0d0e", theme_color: "#0c0d0e", icons: [192, 512].map((size) => ({ src: `${BASE}/icon-${size}.png`, sizes: `${size}x${size}`, type: "image/png", purpose: "any" })),
}));
writeFileSync(join(OUT, ".nojekyll"), "");

// License texts of everything that is delivered.
const packages = ["mediabunny", "@mediabunny/mp3-encoder", "@mediabunny/aac-encoder", "@mediabunny/flac-encoder", "@ffmpeg/core", "next", "react", "react-dom", "scheduler", "@swc/helpers", "lucide-react", "tailwindcss",
  "@fontsource-variable/inter", "@fontsource-variable/jetbrains-mono", "@fontsource-variable/space-grotesk"];
const licenses = packages.map((name) => {
  const folder = join(WEB, "node_modules", name);
  const { version, license, repository } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  const found = readdirSync(folder, { withFileTypes: true }).filter(({ name: file }) => /^(licen[sc]e|copying|notice)/i.test(file)).flatMap((entry) => {
    const path = join(folder, entry.name);
    return entry.isFile() ? [path] : readdirSync(path, { recursive: true, withFileTypes: true }).filter((inner) => inner.isFile()).map((inner) => join(inner.parentPath, inner.name));
  });
  // GPL-2.0-or-later, so the GPL-3.0 text at the end of this file covers it.
  const elsewhere = name === "@ffmpeg/core" ? "The text of the GPL is at the end of this file." : null;
  if (!found.length && !elsewhere) throw new Error(`${name} has no license file`);
  const source = typeof repository === "string" ? repository : repository?.url;
  return `${"=".repeat(80)}\n${name} ${version}, ${license}\nSource: ${source?.replace(/^git\+/, "") ?? `https://www.npmjs.com/package/${name}`}\n${"=".repeat(80)}\n\n${found.map((path) => readFileSync(path, "utf8")).join("\n\n") || elsewhere}`;
});
const own = readFileSync(join(WEB, "../LICENSE"), "utf8");
writeFileSync(join(OUT, "licenses.txt"), `DROP is free software under GPL-3.0-or-later. Its source: https://github.com/020zero/drop\n
The website includes the packages below. ffmpeg-core is FFmpeg with x264, x265, libvpx, LAME, Opus, Vorbis, Theora, WebP and others, built by the ffmpeg.wasm project.
The exact source and build steps for it: https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v${JSON.parse(readFileSync(join(CORE, "package.json"), "utf8")).version}\n\n${licenses.join("\n\n")}\n\n${"=".repeat(80)}\nGPL-3.0, the license of DROP\n${"=".repeat(80)}\n\n${own}`);

/*
 * What a visitor keeps for use without internet: every page, the data that Next.js needs to move between them, and what converts files.
 * Not kept are letters of other alphabets, for which the system has fonts, and the AAC encoder, which sw.js adds where the browser has none.
 * The main menu is loaded ahead in pieces. Other links only ask for index.txt.
 */
const stored = files().filter((name) => !/^(engine\/|sitemap|robots|licenses|social|\.nojekyll|404|_not-found)|\.map$/.test(name))
  .filter((name) => !name.endsWith(".woff2") || /-latin-wght-normal\./.test(name)).filter((name) => name !== `worker/${aac}`)
  .filter((name) => !/(^|\/)__next\./.test(name) || /^(media-downloader\/)?__next\./.test(name));
const stamp = hash(stored.map((name) => `${name}${hash(readFileSync(join(OUT, name))).digest("hex")}`).join()).digest("hex").slice(0, 12);
const kept = stored.map((name) => `${BASE}/${name.replace(/index\.html$/, "")}`);
writeFileSync(join(OUT, "sw.js"), readFileSync(join(WEB, "site/sw.js"), "utf8").replace("@VERSION@", stamp).replace('["@FILES@"]', JSON.stringify(kept)).replace("@AAC@", `${BASE}/worker/${aac}`).replace("@ENGINE@", ENGINE));
const size = (names) => (names.reduce((sum, name) => sum + readFileSync(join(OUT, name)).length, 0) / 1024 / 1024).toFixed(1);
console.log(`Built ${pages.length} pages. ${size(files())} MB in all, ${size(stored)} MB kept for offline use.`);
