/* Draws the icons and the social preview from HTML, in DROP's own fonts and colours: node site/images.mjs */
import { chromium } from "@playwright/test";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const font = (name) => { const folder = join(here, "../node_modules/@fontsource-variable", name, "files"); return readFileSync(join(folder, readdirSync(folder).find((f) => /latin-wght-normal\.woff2$/.test(f) && !f.includes("ext")))).toString("base64"); };
const css = `@font-face{font-family:D;font-weight:300 700;src:url(data:font/woff2;base64,${font("space-grotesk")})}*{margin:0;box-sizing:border-box}body{background:#0c0d0e;color:#f4f5f0;font-family:D}`;
const browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome" });
const page = await browser.newPage();
const shoot = async (name, width, height, body) => { await page.setViewportSize({ width, height }); await page.setContent(`<style>${css}</style>${body}`); await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: join(here, name) }); };
await shoot("social.png", 1200, 630, `<div style="height:630px;padding:76px 84px;display:flex;flex-direction:column;justify-content:space-between">
<div style="font-size:54px;font-weight:600;letter-spacing:-.06em">drop<span style="color:#c5fa75">.</span></div>
<div style="font-size:118px;line-height:.96;font-weight:500;letter-spacing:-.06em"><span style="color:#92969e">Less clicking.</span><br>More converting.</div>
<div style="font-size:30px;color:#92969e;letter-spacing:-.01em">Video, audio and images. On your own device, free and open source.</div></div>`);
for (const size of [180, 192, 512]) await shoot(`icon-${size}.png`, size, size, `<div style="width:${size}px;height:${size}px;background:#17191c;display:grid;place-items:center"><div style="width:37.5%;height:37.5%;border-radius:50%;background:#c5fa75"></div></div>`);
await browser.close();
