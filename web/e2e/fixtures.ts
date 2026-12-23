import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const tool = (name: string) => { const local = resolve(__dirname, `../../.tools/ffmpeg/bin/${name}.exe`); return existsSync(local) ? local : name; };
export const MEDIA = join(tmpdir(), "drop-e2e-media");
export const file = (name: string) => join(MEDIA, name);

export interface Stream { codec_type: string; codec_name: string; width?: number; height?: number; sample_rate?: string; channels?: number; bit_rate?: string; disposition: { attached_pic: number } }
export function probe(path: string): { streams: Stream[]; format: { duration?: string; format_name: string; size: string; tags?: Record<string, string> } } {
  return JSON.parse(execFileSync(tool("ffprobe"), ["-v", "error", "-of", "json", "-show_streams", "-show_format", path]).toString());
}

/** Real media, made once with FFmpeg. */
export default function setup() {
  mkdirSync(MEDIA, { recursive: true });
  const make = (name: string, ...args: string[]) => existsSync(file(name)) || execFileSync(tool("ffmpeg"), ["-v", "error", "-y", ...args, file(name)]);
  make("clip.mp4", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=24:d=6", "-f", "lavfi", "-i", "sine=440:d=6", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac");
  make("silent.mp4", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=24:d=3", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p");
  make("song.mp3", "-f", "lavfi", "-i", "sine=440:d=5", "-c:a", "libmp3lame", "-b:a", "192k");
  make("photo.png", "-f", "lavfi", "-i", "testsrc2=s=1200x800", "-frames:v", "1");
  make("loop.gif", "-f", "lavfi", "-i", "testsrc2=s=200x120:r=10:d=2");
}
