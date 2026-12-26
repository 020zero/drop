import { SERVER } from "./hosted";
import type { Draft } from "./outputs";
import { MEDIA, SOUND, VIDEO } from "./pick";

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
  /** The page it belongs to and is linked from. Only tools without one are in the row of tools. */
  parent?: string;
  /** [text](slug) in an answer becomes a link to another page. */
  notes: { question: string; answer: string }[];
}

const MANY = { question: "Can I convert several at once?", answer: "Yes. Choose or drop them together. Each one is saved as a file of its own." };
const HEARD = `${SOUND},${VIDEO}`; // a video has sound too
const PRIVATE = { question: "Is my file uploaded?", answer: "No. The page reads the file on your device and converts it there. After it has loaded you can even disconnect from the internet." };
const LIMIT = { question: "Is there a size limit?", answer: "Not one that DROP sets. Results are written to your disk space instead of memory where the browser allows it. Very long videos still take a while, and older phones may stop earlier." };

export const TOOLS: Tool[] = [
  {
    slug: "video-to-mp3", name: "Video to MP3", title: "Video to MP3 Converter: MP4 to MP3 Without Upload | DROP",
    description: "Turn MP4, MOV, MKV or WEBM video into MP3 on your own device. Free, no upload, no ads, no account. Choose 96 to 320 kbps and cut the part you need.",
    heading: "Video to MP3", lead: "Take the sound out of a video and save it as MP3.", accept: VIDEO, preset: { mode: "audio", format: "mp3" },
    notes: [PRIVATE,
      { question: "Which quality should I choose?", answer: "Best available follows the video's own sound, which is usually right. A higher number than the source has makes a larger file, not a better one." },
      { question: "Can I keep the sound as it is?", answer: "Yes. MP3 plays everywhere, but each conversion loses a little. You can also [extract the audio](extract-audio) without converting it." },
      { question: "Can I save only a part?", answer: "Yes. Open More options and move the trim handles, or type the start and end time." },
      { question: "Which videos work?", answer: "MP4, MOV, MKV, WEBM and TS open directly. AVI, WMV and FLV work too, but need an extra 32 MB converter that loads once." }],
  },
  {
    slug: "audio-converter", name: "Audio converter", title: "Online Audio Converter: MP3, M4A, WAV, FLAC, OPUS | DROP",
    description: "Convert audio between MP3, M4A, AAC, OPUS, FLAC and WAV in your browser. Free and open source, with no upload, no ads and no account.",
    heading: "Audio converter", lead: "Change audio to MP3, M4A, AAC, OPUS, FLAC or WAV.", accept: HEARD, preset: { mode: "audio", format: "mp3" },
    notes: [PRIVATE,
      { question: "Which format should I choose?", answer: "MP3 plays everywhere. OPUS is the smallest for its quality. FLAC and WAV keep every detail of the source, but cannot bring back what an MP3 already lost." },
      { question: "Are the title and cover kept?", answer: "Yes, where the new format can hold them. AAC files have no place for either, and WAV has none for a cover." },
      { question: "Does it open voice messages?", answer: "Yes. WhatsApp keeps them as OPUS files, which many players and editors refuse. As MP3 they open everywhere." },
      { question: "Can I convert several files at once?", answer: "Yes. Choose or drop them together. They are converted one after the other with the same settings." }],
  },
  {
    slug: "video-converter", name: "Video converter", title: "Video Converter: MP4, MOV, MKV, WEBM Without Upload | DROP",
    description: "Convert video to MP4, MOV, MKV or WEBM on your own device. Uses your browser's built-in encoder. Free, no upload, no ads, no account.",
    heading: "Video converter", lead: "Change a video to MP4, MOV, MKV or WEBM, or make it smaller in resolution.", accept: `${VIDEO},image/gif`, preset: { mode: "video", format: "mp4" },
    notes: [PRIVATE, LIMIT,
      { question: "Does converting lose quality?", answer: "Often not at all. When the new format can hold the picture as it is, DROP only moves it over, which takes seconds. Changing the resolution or codec does re-encode it." },
      { question: "What about iPhone videos?", answer: "They are MOV files and usually move into MP4 without any loss. There is more about that under [MOV to MP4](mov-to-mp4)." },
      { question: "How fast is it?", answer: "Modern browsers use the video chip of your device. Files that the browser cannot read, such as AVI or WMV, use a much slower converter. DROP on your computer is faster for those." }],
  },
  {
    slug: "video-compressor", name: "Video compressor", title: "Video Compressor: Reduce Video Size Without Upload | DROP",
    description: "Make a video smaller on your own device, by level or to a size in MB. Free, no upload, no watermark, no ads and no account.",
    heading: "Video compressor", lead: "Make a video smaller, by strength or down to a size in MB.", accept: VIDEO, preset: { mode: "video", format: "mp4", compression: "balanced" },
    notes: [PRIVATE, LIMIT,
      { question: "How do I reach a certain size?", answer: "Set Compression to Target size and enter the number of MB, or start where [a size is already set](compress-video-to-size). DROP checks the result and tries again with less data if it came out too large." },
      { question: "What makes the largest difference?", answer: "Resolution. A 4K video saved as 1080p is far smaller and looks the same on most screens. Combine it with Balanced." }],
  },
  {
    slug: "video-trimmer", name: "Video trimmer", title: "Video Cutter and Trimmer Without Upload or Watermark | DROP",
    description: "Cut a video to the part you need, at the exact frame or instantly without re-encoding. Free, on your own device, no upload, no watermark.",
    heading: "Video trimmer", lead: "Keep the part of a video you need.", accept: VIDEO, preset: { mode: "video", format: "mp4", preciseTrim: true }, watch: true,
    notes: [PRIVATE,
      { question: "What does the exact frame option do?", answer: "With it on, the cut is exactly where you put it and the video is encoded again. With it off, the video is copied without any loss in seconds, but it can start a little earlier, at the nearest key frame." },
      { question: "Is there a watermark?", answer: "No. The result holds nothing that was not in your video." }],
  },
  {
    slug: "audio-trimmer", name: "Audio trimmer", title: "MP3 Cutter and Audio Trimmer, Free and No Upload | DROP",
    description: "Cut MP3, M4A, WAV, FLAC and other audio in your browser and save it in any format. Free, no upload, no ads, no account.",
    heading: "Audio trimmer", lead: "Cut a song, recording or voice message to length.", accept: HEARD, preset: { mode: "audio", format: "mp3", preciseTrim: true }, watch: true,
    notes: [PRIVATE,
      { question: "Can I cut without losing quality?", answer: "Yes. Choose Original audio as the format. The sound is then copied, and the cut can be off by up to a quarter of a second." },
      { question: "Can I even out the volume?", answer: "Yes, under More options. That needs an extra 32 MB converter, which loads once." }],
  },
  {
    slug: "image-converter", name: "Image converter", title: "Image Converter and Compressor: JPG, PNG, WEBP | DROP",
    description: "Convert images to JPG, PNG or WEBP, compress and resize them, several at once. Free, on your own device, no upload and no account.",
    heading: "Image converter", lead: "Change pictures to JPG, PNG or WEBP, smaller if you like.", accept: "image/*", preset: { mode: "image", format: "jpg", quality: 90 },
    notes: [PRIVATE,
      { question: "Which format should I choose?", answer: "JPG opens everywhere and suits photos, so [WEBP to JPG](webp-to-jpg) and [PNG to JPG](png-to-jpg) are the usual ways. PNG loses nothing, which helps when a picture is edited again: [JPG to PNG](jpg-to-png). WEBP is usually the smallest." },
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

/** Pages about one narrower task. Each starts the tool in its own way and belongs to the page that links to it. */
export const TASKS: Tool[] = [
  {
    slug: "extract-audio", parent: "video-to-mp3", name: "Extract audio", title: "Extract Audio From Video Without Losing Quality | DROP",
    description: "Take the original sound out of a video without converting it, as M4A, OPUS or WAV, or choose MP3. Free, on your own device, with no upload.",
    heading: "Extract audio from\u00a0video", lead: "Save the sound exactly as it is in the video.", accept: VIDEO, preset: { mode: "audio", format: "original" },
    notes: [PRIVATE,
      { question: "Which file do I get?", answer: "The kind that is already in the video. MP4 and MOV usually give M4A, WEBM gives OPUS or OGG, and some cameras give WAV." },
      { question: "Why not MP3?", answer: "Because nothing is lost this way, and it takes only a moment. If a player refuses the file, choose MP3 under Format or go to [Video to MP3](video-to-mp3)." },
      { question: "Can I save only a part?", answer: "Yes, with the trim handles under More options. The sound is copied, so the cut can be off by up to a quarter of a second." }],
  },
  {
    slug: "mov-to-mp4", parent: "video-converter", name: "MOV to MP4", title: "MOV to MP4 Converter Without Losing Quality | DROP",
    description: "Turn MOV videos from an iPhone, Mac or camera into MP4 on your own device, without loss where possible. Free, no upload, no watermark.",
    heading: "MOV to MP4", lead: "Turn videos from an iPhone, Mac or camera into MP4.", accept: ".mov,video/quicktime,video/*", preset: { mode: "video", format: "mp4" },
    notes: [PRIVATE, LIMIT,
      { question: "Does it lose quality?", answer: "Not with H.264 or HEVC, which phones and most cameras record. DROP moves that picture into MP4 as it is, which takes seconds. Other kinds, such as ProRes, have to be encoded again." },
      { question: "Why does the MP4 not play somewhere?", answer: "Newer iPhones record in HEVC, which older devices and programs cannot open. Choose H.264 as the video codec under More options. That takes longer, but it plays nearly everywhere." }],
  },
  {
    slug: "compress-video-to-size", parent: "video-compressor", name: "Compress to a size", title: "Compress Video to 10, 25 or 50 MB Without Upload | DROP",
    description: "Enter the most MB you may send and get a video that stays below it, such as 25 MB for email. Free, on your own device, no watermark.",
    heading: "Compress video to\u00a0a\u00a0size", lead: "Enter the most MB you may send. The video stays below it.", accept: VIDEO, preset: { mode: "video", format: "mp4", compression: "target", targetMb: "25" },
    notes: [PRIVATE,
      { question: "Which number should I enter?", answer: "The limit of the place you send it to. Gmail takes attachments of up to 25 MB, for example. Other limits change often, so look in the help of your app." },
      { question: "Is the limit really kept?", answer: "DROP checks the finished file. If it came out too large, it tries again with less data. If your browser cannot get there, it says so." },
      { question: "How do I keep it sharp?", answer: "The same number of MB has to last for the whole video. Cut it to the part you need, and choose a lower Quality such as 720p or 480p if it is longer than a few minutes." },
      { question: "What if it is already smaller?", answer: "Then DROP does not compress it. It is saved in the format you chose, and the queue says so." }],
  },
  {
    slug: "webp-to-jpg", parent: "image-converter", name: "WEBP to JPG", title: "WEBP to JPG Converter, Free and Without Upload | DROP",
    description: "Turn WEBP pictures into JPG on your own device, one or many at once. Choose the quality and size. Free, no upload, no ads and no account.",
    heading: "WEBP to JPG", lead: "Turn pictures saved from the web into JPG, which opens everywhere.", accept: "image/webp,.webp", preset: { mode: "image", format: "jpg", quality: 90 },
    notes: [PRIVATE,
      { question: "Why do I have WEBP files?", answer: "Many websites send their pictures as WEBP because it is smaller. Some programs, printers and upload forms still only take JPG." },
      { question: "Does it lose quality?", answer: "A little, as every JPG does. High quality is set and hard to tell from the original. Choose PNG under Format to lose nothing." },
      { question: "What about a transparent background?", answer: "It turns white, because JPG has no transparency. PNG keeps it." },
      { question: "And an animated WEBP?", answer: "A JPG holds one picture, so you get the first one." }, MANY],
  },
  {
    slug: "png-to-jpg", parent: "image-converter", name: "PNG to JPG", title: "PNG to JPG Converter, Free and Without Upload | DROP",
    description: "Turn PNG pictures and screenshots into smaller JPG files on your own device, one or many at once. Free, no upload, no ads and no account.",
    heading: "PNG to JPG", lead: "Turn pictures and screenshots into smaller JPG files.", accept: "image/png,.png", preset: { mode: "image", format: "jpg", quality: 90 },
    notes: [PRIVATE,
      { question: "How much smaller is it?", answer: "In our tests photos shrank to a fifth or less. Drawings with large plain areas shrink less, because PNG already stores those well." },
      { question: "When is PNG the better choice?", answer: "For logos, drawings and screenshots with small text. As JPG they can look blurred around the edges." },
      { question: "What about a transparent background?", answer: "JPG has none, so those parts become white. Choose WEBP under Format to keep them." }, MANY],
  },
  {
    slug: "jpg-to-png", parent: "image-converter", name: "JPG to PNG", title: "JPG to PNG Converter, Free and Without Upload | DROP",
    description: "Turn JPG photos into lossless PNG on your own device, one or many at once. Free, no upload, no ads and no account.",
    heading: "JPG to PNG", lead: "Save a photo as PNG, for editing or where only PNG is accepted.", accept: "image/jpeg,.jpg,.jpeg", preset: { mode: "image", format: "png" },
    notes: [PRIVATE,
      { question: "Does it look better as PNG?", answer: "No. PNG keeps what the JPG has and cannot bring back what it lost. It helps when you edit and save a picture several times, because each new JPG loses a little more." },
      { question: "Does the background become transparent?", answer: "No. PNG can hold transparency, but a JPG has none to pass on. DROP does not cut out backgrounds." },
      { question: "Why is the file larger?", answer: "PNG stores every pixel without loss. For a photo that takes several times the space." }, MANY],
  },
];

const PATH = { question: "Where does the file travel?", answer: `From the site straight to your browser. ${SERVER ? "The" : "DROP has no server in between, so the"} site sees your internet address, as it does when you open the page yourself.${SERVER ? " Several links pasted at once go through DROP's server instead." : ""}` };
const RIGHTS = { question: "May I keep it?", answer: "That depends on who made it. Only save what is yours, what its license allows, or what you have permission for." };

/** Pages about one place that links come from. They exist only where the browser can really do it, and are found through /media-downloader/. */
const PLACES: Tool[] = [
  {
    slug: "bluesky-downloader", name: "Bluesky", title: "Bluesky Video Downloader: Save Videos and Photos | DROP",
    description: "Save videos and photos from a public Bluesky post, or only the sound as MP3. Works in your browser with no ads, no account and no extension.",
    heading: "Bluesky video downloader", lead: "Paste the link of a public post to save its video, photos or sound.", accept: VIDEO, preset: { mode: "video", format: "mp4" },
    notes: [
      { question: "Which quality do I get?", answer: "The file that the author uploaded, not the smaller copy that plays in the app. DROP takes it from the account's own data server." },
      { question: "How do I copy the link?", answer: "Open the post, press the share button and choose Copy link to post. A link to a profile is not enough." },
      { question: "What about several photos?", answer: "They arrive in one ZIP, and each can also be saved alone. Tap a photo in the preview to leave it out." },
      { question: "Why is a post refused?", answer: "Some people only show their posts to signed-in visitors. DROP respects that. Posts that only embed a GIF or a link from elsewhere have no file of their own." }, PATH, RIGHTS],
  },
  {
    slug: "mastodon-downloader", name: "Mastodon", title: "Mastodon Video Downloader for Any Server | DROP",
    description: "Save video, GIFs, audio and photos from public Mastodon posts on any server. Works in your browser with no ads, no account and no extension.",
    heading: "Mastodon video downloader", lead: "Paste the link of a public post, from any Mastodon server.", accept: VIDEO, preset: { mode: "video", format: "mp4" },
    notes: [
      { question: "Which servers work?", answer: "Any that shows public posts to visitors, which most do. DROP asks the server in the link, so nothing has to be set up. Servers that hide posts from visitors answer with an error." },
      { question: "Why does a GIF become an MP4?", answer: "Mastodon stores animations as silent MP4 videos. Short ones can be turned back into a GIF. For longer ones MP4 is preselected, because a GIF of them would be many times larger." },
      { question: "Can I save only the sound?", answer: "Yes. Choose Audio, then MP3, M4A or another format. Audio posts work too." },
      { question: "What about private posts?", answer: "They stay private. DROP only sees what every visitor sees." }, PATH, RIGHTS],
  },
  {
    slug: "peertube-downloader", name: "PeerTube", title: "PeerTube Downloader: MP4 in Any Quality, or MP3 | DROP",
    description: "Download PeerTube videos as MP4 in the quality you choose, or save only the sound as MP3. Works with any instance, in your browser, with no ads.",
    heading: "PeerTube downloader", lead: "Paste a video link from any instance. Save it as MP4, or only its sound as MP3.", accept: VIDEO, preset: { mode: "video", format: "mp4" },
    notes: [
      { question: "What is better than PeerTube's own button?", answer: "For the plain video, nothing: that button is fine. DROP helps when you want MP3 or another format, a single part, the thumbnail or a still picture." },
      { question: "Which qualities are there?", answer: "Exactly those the instance has, with their sizes. Only the one you choose is downloaded." },
      { question: "How is the MP3 made?", answer: "Many instances keep the sound as a file of its own. DROP fetches only that and converts it on your device, so an hour of talk does not need the whole video." },
      { question: "Why is a video refused?", answer: "Its owner has turned downloads off, it needs a password, or it is live." }, PATH, RIGHTS],
  },
  {
    slug: "internet-archive-downloader", name: "Internet Archive", title: "Internet Archive Downloader: Albums as MP3 or FLAC | DROP",
    description: "Save concerts, albums, films and recordings from archive.org. Pick the tracks and get MP3, FLAC or MP4 in one ZIP, with no ads and no account.",
    heading: "Internet Archive downloader", lead: "Paste a link from archive.org, pick the tracks, and get them in the format you want.", accept: HEARD, preset: { mode: "audio", format: "mp3" },
    notes: [
      { question: "Which formats can I get?", answer: "MP3, M4A, OPUS, FLAC and WAV, or the original. If the Archive already has a good MP3, DROP takes that one, because converting it again would only cost quality." },
      { question: "How do I get a whole concert?", answer: "Paste the link of its page, the one with /details/ in it. All tracks are selected. They arrive in one ZIP, numbered and with their titles." },
      { question: "What about films?", answer: "They work too. Old AVI and MPEG files take too long to convert in a browser, so DROP offers the Archive's MP4 version and says so." },
      { question: "Why is an item refused?", answer: "The Archive only lends or streams some items. DROP does not go around that. Links to a whole collection are not read either, only to one item in it." }, PATH, RIGHTS],
  },
  {
    slug: "wikimedia-commons-downloader", name: "Wikimedia Commons", title: "Wikimedia Commons Downloader: Files and Categories | DROP",
    description: "Save pictures, video and sound from Wikimedia Commons, one file or a category as a ZIP, and convert WEBM to MP4 or OGG to MP3 on the way. No ads.",
    heading: "Wikimedia Commons downloader", lead: "Paste a file or a category. Get the original, or a format your programs can open.", accept: MEDIA, preset: { mode: "image", format: "original" },
    notes: [
      { question: "Can I save a whole category?", answer: "Up to 60 files of it at once, as one ZIP. Files in its subcategories are not included." },
      { question: "Why convert at all?", answer: "Commons only keeps open formats, so its videos are WEBM or OGV and its sounds are often OGG. Many phones and editors want MP4 and MP3 instead." },
      { question: "Do links from Wikipedia work?", answer: "Yes, if the picture is on Commons, which most are. Click a picture in an article and copy the address then." },
      { question: "Do I have to name the author?", answer: "Usually. Nearly every file has a license that asks for it. The file's page on Commons shows the name and the license." }, PATH],
  },
];

export const SOURCES = PLACES.map((place): Tool => ({ ...place, parent: "media-downloader" }));

/** Everything that app/[tool] shows. */
export const PAGES = [...TOOLS, ...TASKS, ...SOURCES];

/** Where the website is served from. A server with a domain of its own names it while building. */
export const SITE = process.env.NEXT_PUBLIC_DROP_SITE || "https://020zero.github.io";
export const BASE = process.env.NEXT_PUBLIC_DROP_BASE ?? "";
export const address = (slug = "") => `${SITE}${BASE}/${slug ? `${slug}/` : ""}`;
