import type { Draft } from "./outputs";

/** The website's pages. Each one is the same tool, set up for one task, and says only what that task really does. */
export interface Tool {
  slug: string;
  /** Short name for links. */
  name: string;
  title: string;
  description: string;
  heading: string;
  lead: string;
  accept: string;
  preset: Partial<Draft>;
  watch?: boolean;
  notes: { question: string; answer: string }[];
}

const VIDEO = "video/*,.mkv,.avi,.flv,.wmv,.ts";
const SOUND = "audio/*,video/*,.flac,.opus,.mkv";
const PRIVATE = { question: "Is my file uploaded?", answer: "No. The page reads the file on your device and converts it there. After it has loaded you can even disconnect from the internet." };
const LIMIT = { question: "Is there a size limit?", answer: "Not one that DROP sets. Results are written to your disk space instead of memory where the browser allows it. Very long videos still take a while, and older phones may stop earlier." };

export const TOOLS: Tool[] = [
  {
    slug: "video-to-mp3", name: "Video to MP3", title: "Video to MP3 Converter, Free and Without Upload | DROP",
    description: "Turn MP4, MOV, MKV or WEBM video into MP3 on your own device. Free, no upload, no ads, no account. Choose 96 to 320 kbps and cut the part you need.",
    heading: "Video to MP3", lead: "Take the sound out of a video and save it as MP3.", accept: VIDEO, preset: { mode: "audio", format: "mp3" },
    notes: [PRIVATE,
      { question: "Which quality should I choose?", answer: "Best available follows the video's own sound, which is usually right. A higher number than the source has makes a larger file, not a better one." },
      { question: "Can I save only a part?", answer: "Yes. Open More options and move the trim handles, or type the start and end time." },
      { question: "Which videos work?", answer: "MP4, MOV, MKV, WEBM and TS open directly. AVI, WMV and FLV work too, but need an extra 32 MB converter that loads once." }],
  },
  {
    slug: "audio-converter", name: "Audio converter", title: "Online Audio Converter: MP3, M4A, WAV, FLAC, OPUS | DROP",
    description: "Convert audio between MP3, M4A, AAC, OPUS, FLAC and WAV in your browser. Free and open source, with no upload, no ads and no account.",
    heading: "Audio converter", lead: "Change audio to MP3, M4A, AAC, OPUS, FLAC or WAV.", accept: SOUND, preset: { mode: "audio", format: "mp3" },
    notes: [PRIVATE,
      { question: "Which format should I choose?", answer: "MP3 plays everywhere. OPUS is the smallest for its quality. FLAC and WAV keep every detail of the source, but cannot bring back what an MP3 already lost." },
      { question: "Are the title and cover kept?", answer: "Yes, where the new format can hold them. AAC files have no place for either, and WAV has none for a cover." },
      { question: "Can I convert several files at once?", answer: "Yes. Choose or drop them together. They are converted one after the other with the same settings." }],
  },
  {
    slug: "video-converter", name: "Video converter", title: "Video Converter: MP4, MOV, MKV, WEBM Without Upload | DROP",
    description: "Convert video to MP4, MOV, MKV or WEBM on your own device. Uses your browser's built-in encoder. Free, no upload, no ads, no account.",
    heading: "Video converter", lead: "Change a video to MP4, MOV, MKV or WEBM, or make it smaller in resolution.", accept: `${VIDEO},image/gif`, preset: { mode: "video", format: "mp4" },
    notes: [PRIVATE, LIMIT,
      { question: "Does converting lose quality?", answer: "Often not at all. When the new format can hold the picture as it is, DROP only moves it over, which takes seconds. Changing the resolution or codec does re-encode it." },
      { question: "How fast is it?", answer: "Modern browsers use the video chip of your device. Files that the browser cannot read, such as AVI or WMV, use a much slower converter. DROP on your computer is faster for those." }],
  },
  {
    slug: "video-compressor", name: "Video compressor", title: "Video Compressor: Reduce Video Size Without Upload | DROP",
    description: "Make a video smaller on your own device, by level or to a size in MB. Free, no upload, no watermark, no ads and no account.",
    heading: "Video compressor", lead: "Make a video smaller, by strength or down to a size in MB.", accept: VIDEO, preset: { mode: "video", format: "mp4", compression: "balanced" },
    notes: [PRIVATE, LIMIT,
      { question: "How do I reach a certain size?", answer: "Set Compression to Target size and enter the number of MB. DROP checks the result and tries again with less data if it came out too large." },
      { question: "What makes the largest difference?", answer: "Resolution. A 4K video saved as 1080p is far smaller and looks the same on most screens. Combine it with Balanced." }],
  },
  {
    slug: "video-trimmer", name: "Video trimmer", title: "Video Trimmer: Cut Video Online Without Upload | DROP",
    description: "Cut a video to the part you need, at the exact frame or instantly without re-encoding. Free, on your own device, no upload, no watermark.",
    heading: "Video trimmer", lead: "Keep the part of a video you need.", accept: VIDEO, preset: { mode: "video", format: "mp4", preciseTrim: true }, watch: true,
    notes: [PRIVATE,
      { question: "What does the exact frame option do?", answer: "With it on, the cut is exactly where you put it and the video is encoded again. With it off, the video is copied without any loss in seconds, but it can start a little earlier, at the nearest key frame." },
      { question: "Is there a watermark?", answer: "No. The result holds nothing that was not in your video." }],
  },
  {
    slug: "audio-trimmer", name: "Audio trimmer", title: "Audio Trimmer: Cut MP3 and Other Audio Online | DROP",
    description: "Cut MP3, M4A, WAV, FLAC and other audio in your browser and save it in any format. Free, no upload, no ads, no account.",
    heading: "Audio trimmer", lead: "Cut a song, recording or voice message to length.", accept: SOUND, preset: { mode: "audio", format: "mp3", preciseTrim: true }, watch: true,
    notes: [PRIVATE,
      { question: "Can I cut without losing quality?", answer: "Yes. Choose Original audio as the format. The sound is then copied, and the cut can be off by up to a quarter of a second." },
      { question: "Can I even out the volume?", answer: "Yes, under More options. That needs an extra 32 MB converter, which loads once." }],
  },
  {
    slug: "image-converter", name: "Image converter", title: "Image Converter and Compressor: JPG, PNG, WEBP | DROP",
    description: "Convert images to JPG, PNG or WEBP, compress and resize them, several at once. Free, on your own device, no upload and no account.",
    heading: "Image converter", lead: "Change pictures to JPG, PNG or WEBP, smaller if you like.", accept: "image/*", preset: { mode: "image", format: "jpg", quality: 90 },
    notes: [PRIVATE,
      { question: "Are location and camera details kept?", answer: "No. The picture is written anew, so the place and camera stored in photos are left out. That is good to know before you share one." },
      { question: "How do I make a picture smaller?", answer: "Choose WEBP or JPG with a lower quality, or enter a width under More options. PNG is lossless, so photos stay large in it." },
      { question: "Which pictures can it open?", answer: "JPG, PNG, WEBP, GIF, BMP and AVIF. HEIC photos from iPhones do not open in most browsers." }],
  },
  {
    slug: "video-to-image", name: "Video to image", title: "Video to JPG: Save a Frame From a Video | DROP",
    description: "Save a single frame of a video as JPG, PNG or WEBP at full resolution. Free, on your own device, no upload and no account.",
    heading: "Video to image", lead: "Save one moment of a video as a picture.", accept: VIDEO, preset: { mode: "image", format: "jpg", quality: 90, source: "frame", frameAt: "" },
    notes: [PRIVATE,
      { question: "How do I choose the moment?", answer: "Play the video and pause it there, or type the time in Frame at, such as 1:30 or 12.5 for tenths of a second." },
      { question: "How large is the picture?", answer: "As large as the video. A 4K video gives a picture of 3840 by 2160 pixels. Choose PNG if every detail matters." }],
  },
];

export const SITE = "https://020zero.github.io";
export const BASE = process.env.NEXT_PUBLIC_DROP_BASE ?? "";
export const address = (slug = "") => `${SITE}${BASE}/${slug ? `${slug}/` : ""}`;
