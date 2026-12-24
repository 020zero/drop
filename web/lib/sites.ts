/*
 * Sites that a web page cannot read, by name, so a pasted link gets its answer at once and nothing is sent to them.
 * What DROP on a computer can do with them is in docs/PLATFORMS.md.
 */
const APP: [RegExp, string][] = [
  [/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/, "YouTube"], [/(^|\.)(instagram\.com|instagr\.am)$/, "Instagram"], [/(^|\.)threads\.(net|com)$/, "Threads"],
  [/(^|\.)(facebook\.com|fb\.watch|fb\.com)$/, "Facebook"], [/(^|\.)tiktok\.com$/, "TikTok"], [/(^|\.)(pinterest(\.\w{2,3}){1,2}|pin\.it)$/, "Pinterest"], [/^((www|mobile|m)\.)?(x\.com|twitter\.com)$/, "X"],
  [/(^|\.)soundcloud\.com$/, "SoundCloud"], [/(^|\.)twitch\.tv$/, "Twitch"], [/(^|\.)kick\.com$/, "Kick"], [/(^|\.)tumblr\.com$/, "Tumblr"], [/^(www\.)?(t\.me|telegram\.me)$/, "Telegram"],
  [/(^|\.)linkedin\.com$/, "LinkedIn"], [/(^|\.)ted\.com$/, "TED"], [/(^|\.)bilibili\.com$/, "BiliBili"], [/^(www\.)?flickr\.com$/, "Flickr"], [/^(www\.)?(giphy|tenor|imgur)\.com$/, "GIF"],
];
const NOWHERE: [RegExp, string][] = [
  [/^(www\.)?vimeo\.com$/, "Vimeo"], [/(^|\.)dailymotion\.com$/, "Dailymotion"], [/(^|\.)reddit\.com$|^redd\.it$/, "Reddit"], [/(^|\.)netflix\.com$/, "Netflix"], [/(^|\.)spotify\.com$/, "Spotify"], [/^music\.apple\.com$/, "Apple Music"], [/(^|\.)primevideo\.com$/, "Prime Video"], [/(^|\.)disneyplus\.com$/, "Disney+"],
];

const find = (link: string, list: [RegExp, string][]) => {
  let host: string;
  try { host = new URL(link.includes("://") ? link : `https://${link}`).hostname.replace(/\.$/, ""); } catch { return null; }
  return list.find(([pattern]) => pattern.test(host))?.[1] ?? null;
};
/** The name of a site that needs DROP on a computer, or null. */
export const needsApp = (link: string) => find(link, APP);
/** The name of a site that keeps out every version of DROP, or null. */
export const keepsOut = (link: string) => find(link, NOWHERE);
