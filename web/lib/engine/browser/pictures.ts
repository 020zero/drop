import type { JobOptions } from "../../types";
import { pictureSize, Refused } from "./plan";

/** What a picture file is, from its first bytes. The name of a file proves nothing. */
export function pictureType(head: Uint8Array): string | null {
  const text = String.fromCharCode(...head.subarray(0, 32));
  if (text.startsWith("\x89PNG")) return "png";
  if (text.startsWith("\xff\xd8\xff")) return "jpg";
  if (text.startsWith("GIF8")) return "gif";
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "webp";
  if (text.startsWith("BM") && head[6] === 0 && head[7] === 0) return "bmp";
  if (text.slice(4, 8) === "ftyp" && /avif|avis/.test(text.slice(8, 32))) return "avif";
  if (text.slice(4, 8) === "ftyp" && /heic|heix|hevc|mif1|msf1/.test(text.slice(8, 32))) return "heic";
  return null;
}

/** Frames and length of a GIF, read from its blocks. The browser does not tell. */
export function gifTiming(data: Uint8Array): { frames: number; duration: number } {
  let at = 13 + (data[10] & 0x80 ? 3 * 2 ** ((data[10] & 7) + 1) : 0);
  let frames = 0;
  let hundredths = 0;
  const skip = () => { while (data[at]) at += data[at] + 1; at += 1; };
  while (at < data.length && data[at] !== 0x3b) {
    if (data[at] === 0x21) {
      if (data[at + 1] === 0xf9) hundredths += (data[at + 4] | (data[at + 5] << 8)) || 10; // browsers show frames without a delay for a tenth
      at += 2;
      skip();
    } else if (data[at] === 0x2c) {
      frames += 1;
      at += 10 + (data[at + 9] & 0x80 ? 3 * 2 ** ((data[at + 9] & 7) + 1) : 0) + 1;
      skip();
    } else break;
  }
  return { frames, duration: hundredths / 100 };
}

export async function openPicture(file: Blob, type: string | null): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file);
  } catch {
    throw new Refused(type === "heic" ? "This browser cannot open HEIC photos. Safari can, and so can DROP on your computer." : "This picture could not be read. It may be damaged, or of a kind this browser does not know.");
  }
}

/** Width and height as a JPEG file states them. Chrome opens a large one smaller on a phone with little memory, and does not say so. */
export function jpegSize(data: Uint8Array): [number, number] | null {
  for (let at = 2; at + 8 < data.length && data[at] === 0xff; at += 2 + data[at + 2] * 256 + data[at + 3]) {
    while (data[at + 1] === 0xff) at += 1; // a part may be preceded by any number of these
    const kind = data[at + 1];
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return [data[at + 7] * 256 + data[at + 8], data[at + 5] * 256 + data[at + 6]];
  }
  return null;
}

type Drawable = ImageBitmap | OffscreenCanvas;
const TOO_LARGE = "This picture is too large for this browser. A smaller width under More options helps.";
/** From this many pixels on, some phones need care. */
const LARGE = 4096 * 4096;

export function draw(source: Drawable, width: number, height: number, background?: string): OffscreenCanvas {
  let current: Drawable = source;
  // Halving step by step keeps fine detail that one large jump would skip over.
  while (current.width > width * 2 && current.height > height * 2) current = paint(current, Math.round(current.width / 2), Math.round(current.height / 2), background);
  return paint(current, width, height, background);
}

function paint(source: Drawable, width: number, height: number, background?: string): OffscreenCanvas {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (context && width * height > LARGE) {
    // iPhones before iOS 18 stay silent about a picture that is too large for them, and leave it empty.
    context.fillRect(0, 0, 1, 1);
    if (!context.getImageData(0, 0, 1, 1).data[3]) throw new Refused("TEST the test drawing was empty");
    context.clearRect(0, 0, 1, 1);
  }
  if (!context) throw new Refused("TEST no context");
  if (background) { context.fillStyle = background; context.fillRect(0, 0, width, height); }
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, width, height);
  return canvas;
}

const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

/** Width and height of a picture that was just written. */
async function sizeOf(blob: Blob): Promise<[number, number] | null> {
  const head = new Uint8Array(await blob.slice(0, 64 * 1024).arrayBuffer());
  if (blob.type === TYPES.jpg) return jpegSize(head);
  if (blob.type !== TYPES.png) return null;
  const number = new DataView(head.buffer);
  return [number.getUint32(16), number.getUint32(20)];
}

/** The picture is a PNG when this browser cannot write the format, as Safari with WEBP. The source is not needed any more afterwards. */
export async function writePicture(source: Drawable, options: JobOptions): Promise<{ blob: Blob; written: boolean; width: number; ext: string }> {
  const ext = options.container === "original" ? "png" : options.container;
  const { width, height } = pictureSize(source.width, source.height, options);
  const canvas = draw(source, width, height, ext === "jpg" ? "#fff" : undefined); // JPG has no transparency
  if ("close" in source) source.close(); // a large photo takes 200 MB, and writing needs some too
  // Safari only draws when the result is asked for. On a slow device, drawing and writing a very large picture in one go
  // takes longer than it waits, and the picture is lost. Reading one pixel makes it draw first.
  const t0 = performance.now();
  if (width * height > LARGE) canvas.getContext("2d")!.getImageData(0, 0, 1, 1);
  const t1 = performance.now();
  const blob = await canvas.convertToBlob({ type: TYPES[ext], quality: (options.image_quality ?? 90) / 100 })
    .catch((error) => { throw new Refused(`TEST write ${error.name} ${error.message}: read ${Math.round(t1 - t0)} ms, write ${Math.round(performance.now() - t1)} ms`); });
  console.log("times", t1 - t0, performance.now() - t1);
  // A browser that lost a very large picture hands out a single black dot instead, and does not say so.
  const size = await sizeOf(blob);
  if (size && (size[0] !== width || size[1] !== height)) throw new Refused(`TEST size ${size}: read ${Math.round(t1 - t0)} ms, write ${Math.round(performance.now() - t1)} ms`);
  return { blob, written: blob.type === TYPES[ext], width, ext };
}

export async function thumbnail(source: Drawable): Promise<Blob> {
  const scale = Math.min(320 / source.width, 320 / source.height, 1);
  return draw(source, Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)), "#111315").convertToBlob({ type: "image/jpeg", quality: 0.8 });
}
