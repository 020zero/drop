import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import shared, { probe } from "../e2e/fixtures";

const tool = (name: string) => { const local = resolve(__dirname, `../../.tools/ffmpeg/bin/${name}.exe`); return existsSync(local) ? local : name; };
export const MEDIA = join(tmpdir(), "drop-site-media");
export const file = (name: string) => (existsSync(join(MEDIA, name)) ? join(MEDIA, name) : join(tmpdir(), "drop-e2e-media", name));
export { probe };
/** Reads every frame. Damaged output fails here even when its header looks right. */
export const decodes = (path: string) => execFileSync(tool("ffmpeg"), ["-v", "error", "-xerror", "-i", path, "-f", "null", "-"], { stdio: "pipe", encoding: "utf8" });
/** Seconds of sound, counted. A bare AAC file does not say how long it is, and FFprobe only guesses. */
export const played = (path: string) => execFileSync(tool("ffmpeg"), ["-v", "error", "-i", path, "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1e8 }).length / 16_000;
/** The size a player shows, with the turn that phones store beside the picture. */
export const shown = (path: string) => execFileSync(tool("ffmpeg"), ["-v", "error", "-i", path, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"], { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1e8 }).subarray(16, 24).reduce<number[]>((size, byte, i) => { size[i >> 2] = (size[i >> 2] ?? 0) * 256 + byte; return size; }, []);
/** A fingerprint of the packets in a file. Equal ones mean that nothing was encoded again. */
export const packets = (path: string, kind: "v" | "a") => execFileSync(tool("ffmpeg"), ["-v", "error", "-i", path, "-map", `0:${kind}:0`, "-c", "copy", "-f", "md5", "-"], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" }).trim();
/** One pixel as [r, g, b]. */
export const pixel = (path: string, x: number, y: number, at = 0) => [...execFileSync(tool("ffmpeg"), ["-v", "error", "-ss", String(at), "-i", path, "-frames:v", "1", "-vf", `crop=1:1:${x}:${y},format=rgb24`, "-f", "rawvideo", "-"], { stdio: ["ignore", "pipe", "pipe"] })];

export default function setup() {
  shared();
  mkdirSync(MEDIA, { recursive: true });
  const make = (name: string, ...args: string[]) => existsSync(join(MEDIA, name)) || execFileSync(tool("ffmpeg"), ["-v", "error", "-y", ...args, join(MEDIA, name)]);
  const clip = ["-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=4", "-f", "lavfi", "-i", "sine=440:d=4"];
  make("old.avi", ...clip, "-c:v", "mpeg4", "-c:a", "libmp3lame");
  make("talk.avi", "-f", "lavfi", "-i", "testsrc2=s=320x240:r=5", "-f", "lavfi", "-i", "anoisesrc=a=0.2:seed=1", "-t", "60", "-c:v", "mpeg4", "-b:v", "80k", "-c:a", "libmp3lame", "-b:a", "96k");
  make("short.avi", "-f", "lavfi", "-i", "mandelbrot=s=640x360:r=25", "-f", "lavfi", "-i", "sine=440", "-t", "4", "-c:v", "mpeg4", "-q:v", "5", "-c:a", "libmp3lame", "-b:a", "64k");
  make("old.wmv", ...clip, "-c:v", "wmv2", "-c:a", "wmav2");
  make("old.flv", ...clip, "-c:v", "flv1", "-ar", "44100", "-c:a", "libmp3lame");
  make("stream.ts", ...clip, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac");
  make("clip.mkv", ...clip, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "libopus");
  make("clip.webm", ...clip, "-c:v", "libvpx-vp9", "-cpu-used", "8", "-deadline", "realtime", "-c:a", "libopus");
  // Red for a second, then green, then blue, so a cut or a frame can be checked by its colour.
  make("colours.mp4", "-f", "lavfi", "-i", "color=red:s=320x240:r=25:d=1", "-f", "lavfi", "-i", "color=lime:s=320x240:r=25:d=1", "-f", "lavfi", "-i", "color=blue:s=320x240:r=25:d=2", "-f", "lavfi", "-i", "sine=440:d=4",
    "-filter_complex", "[0][1][2]concat=n=3[v]", "-map", "[v]", "-map", "3:a", "-c:v", "libx264", "-g", "250", "-sc_threshold", "0", "-pix_fmt", "yuv420p", "-c:a", "aac");
  make("clip.mov", "-i", file("clip.mp4"), "-c", "copy");
  make("phone.mp4", "-display_rotation", "90", "-i", file("clip.mkv"), "-c:v", "copy", "-c:a", "aac");
  make("noisy.mp4", "-f", "lavfi", "-i", "mandelbrot=s=1280x720:r=30", "-f", "lavfi", "-i", "anoisesrc=d=12:a=0.2", "-t", "12", "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "9M", "-pix_fmt", "yuv420p", "-c:a", "aac");
  make("sound.m4a", "-i", file("clip.mp4"), "-vn", "-c:a", "aac");
  make("quiet.wav", "-f", "lavfi", "-i", "sine=300:d=6", "-af", "volume=0.05");
  const tone = ["-f", "lavfi", "-i", "sine=440:d=4"];
  make("tone.caf", ...tone); make("tone.aiff", ...tone); make("tone.wma", ...tone);
  make("deep.flac", "-f", "lavfi", "-i", "sine=440:r=96000:d=3", "-ac", "2", "-sample_fmt", "s32", "-c:a", "flac");
  make("cover.jpg", "-f", "lavfi", "-i", "color=red:s=300x300", "-frames:v", "1");
  make("tagged.mp3", "-i", file("song.mp3"), "-i", join(MEDIA, "cover.jpg"), "-map", "0:a", "-map", "1:v", "-c", "copy", "-disposition:v", "attached_pic", "-metadata", "title=A Test Song", "-metadata", "artist=Someone");
  make("photo.bmp", "-i", file("photo.png")); 
  // Not every FFmpeg can write these. The tests that need them only run where it can.
  const optional = (...args: Parameters<typeof make>) => { try { make(...args); } catch { /* left out */ } };
  optional("tone.amr", "-f", "lavfi", "-i", "sine=440:d=4", "-ar", "8000", "-ac", "1", "-c:a", "libopencore_amrnb");
  optional("old.ogv", ...clip, "-c:v", "libtheora", "-c:a", "libvorbis");
  optional("photo.webp", "-i", file("photo.png")); optional("photo.avif", "-i", file("photo.png"), "-c:v", "libaom-av1", "-still-picture", "1", "-cpu-used", "8", "-frames:v", "1");
  make("plain.jpg", "-i", file("photo.png"), "-frames:v", "1", "-q:v", "2");
  make("photo24.jpg", "-f", "lavfi", "-i", "testsrc2=s=5712x4284", "-frames:v", "1", "-q:v", "4"); // as large as new iPhones take them
  // The same photo with bytes before one of its parts that only fill space. The format allows any number of them.
  const large = readFileSync(join(MEDIA, "photo24.jpg")), size = large.indexOf(Buffer.from([0xff, 0xc0]));
  writeFileSync(join(MEDIA, "photo24-filled.jpg"), Buffer.concat([large.subarray(0, size), Buffer.from([0xff, 0xff, 0xff]), large.subarray(size)]));
  // A photo that names its camera, as phones write it: one entry (Make, 0x010f) in a TIFF block right after the start.
  const maker = Buffer.from("SECRETCAMERA\0");
  const tiff = Buffer.concat([Buffer.from("49492a0008000000" + "0100" + "0f010200" + "0d000000" + "1a000000" + "00000000", "hex"), maker]);
  const exif = Buffer.concat([Buffer.from("Exif\0\0"), tiff]);
  const plain = readFileSync(join(MEDIA, "plain.jpg"));
  writeFileSync(join(MEDIA, "exif.jpg"), Buffer.concat([plain.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif, plain.subarray(2)]));
  make("see-through.png", "-f", "lavfi", "-i", "color=red@0.0:s=100x100,format=rgba", "-frames:v", "1");
}
