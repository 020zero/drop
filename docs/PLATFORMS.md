# Platforms

DROP reads media that is public without signing in. It does not bypass DRM, logins, regional limits or bot checks, and it does not disguise itself as a browser.

Last checked on 22 December 2026 with yt-dlp 2026.12.12, from one home connection. Results depend on your network, and sites change often.

## Works

A file was downloaded from each of these and inspected, on the date above unless noted.

| Site | What was downloaded | Notes |
| --- | --- | --- |
| YouTube | Video, a Short, audio, a trimmed GIF, subtitles, thumbnail | Previewed up to 2160p. |
| Instagram | Single photos, photo carousel, video carousel, reels | The reel and the video carousel arrived without sound. Instagram's own data lists no audio for them. |
| Threads | Photos picked from a carousel, video, audio | Read from the public embed page. |
| X | Photo, GIF, a post with a photo and a video, a post with several videos | Photos arrive in their original size. |
| Facebook | Photo page, single photo posts, a post with three photos, reel, audio from a video | Many posts need an account. |
| Pinterest | Photo, GIF, video | |
| TikTok | Video | 24 December 2026, from another network, because the usual one blocks it. Photo posts are not supported. |
| Tumblr | A post with 11 GIFs, video | Photos were previewed only. |
| Bluesky | Four photos, video | |
| Mastodon | Two photos, video | Tried on two servers. |
| Telegram | Photo, video | Public channels only. |
| LinkedIn | Video, audio | Its page sometimes lacks the video, so DROP tries twice. |
| GIPHY, Tenor, Imgur | GIFs, an Imgur album | |
| Flickr | Photo | At most 1024 pixels wide, which is what Flickr shares through its public interface. |
| SoundCloud | Audio with cover art | Go+ tracks are not available. |
| Twitch, Kick | Clips | Past broadcasts on Twitch were previewed only. |
| TED | Video, subtitles | |
| Internet Archive | Audio | Video was previewed only. Borrow-only items are not available. |
| Wikimedia Commons | Video, subtitles | Images need `DROP_CONTACT`, see below. |
| BiliBili | Audio | |
| PeerTube, Odysee, Loom, Coub, NBC News | Video | A Coub loop is saved once, with the matching part of its song. |
| BBC News, Steam | Pages with several videos | |
| Direct links | Video, audio, images, GIF, HLS, DASH | Covered by the automated tests. |

Links as phone apps share them were checked on 24 December 2026. `youtu.be`, `pin.it`, `fb.watch` and most `facebook.com/share` links worked. For two of those, Facebook asked for an account.

Not checked with a real post: a carousel that mixes photos and videos on Instagram, Threads or Pinterest.

DROP also accepts any page that declares itself to be a single photo through oEmbed or Open Graph. It never saves the lead picture of an article.

## May work

| Site | Status |
| --- | --- |
| Streamable, Rutube, Weibo | Not tested, because the test network blocks them. |
| Snapchat Spotlight | The one link tried had no media any more. |
| VK, OK.ru, Niconico, Mixcloud, CNN | Links were read correctly, but no file was downloaded. |
| Other sites | yt-dlp recognises well over a thousand. Paste a link to find out. |

## Does not work

| Site | Reason |
| --- | --- |
| Instagram, Facebook and Telegram stories, highlights, WhatsApp statuses | Only shown to signed-in accounts. See below. |
| Profile pages on Instagram, Threads and X | Paste the link of one post instead. |
| Netflix, Prime Video, Disney+, Max, Hulu, Apple TV+, Peacock, Paramount+, Crunchyroll, Hotstar | DRM |
| Spotify, Apple Music, Tidal, Deezer, Amazon Music, Qobuz | DRM |
| Vimeo, Dailymotion, Bandcamp | They only accept clients that look like a real browser. |
| Reddit, Rumble, 9GAG | They refuse automated requests that are not signed in. |
| Private, members-only, purchased or age-restricted media | Requires signing in. DROP does not accept cookies or passwords. |
| Live streams in progress | No fixed length or size. |
| Region-locked media | DROP does not disguise your location. |

## Stories, statuses and other restricted media

DROP does not sign in to any site. If a story or status is yours, or you have permission to keep it, save it with the app's own save button and add the files to DROP. You can choose or drop several at once, then convert, compress or trim them.

## Wikimedia images

Wikimedia asks automated tools to name a contact. Set `DROP_CONTACT` in `.env` to your email or website and restart. The value is sent only to hosts of direct image links. This was not tested with a real contact.

## "Resolves to a private network address"

Some internet providers block sites by answering with a private address. DROP refuses to connect to private addresses, so blocked sites show this message. Using another DNS server may help if you are allowed to visit the site.
