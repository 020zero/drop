"""What works, what does not, and why. Served to the interface and mirrored in docs/PLATFORMS.md."""

from __future__ import annotations

import re

SUPPORTED = [
    {"name": "YouTube", "id": "youtube", "media": ["video", "audio", "subtitles", "thumbnail"],
     "note": "Public videos, Shorts, channels and playlists."},
    {"name": "Instagram", "id": "instagram", "media": ["video", "image", "thumbnail"],
     "note": "Public posts, carousels and reels. Stories and some posts need an account. Some reels arrive without sound."},
    {"name": "Threads", "id": "threads", "media": ["video", "audio", "image"],
     "note": "Public posts with photos or video, carousels included."},
    {"name": "X", "id": "x", "media": ["video", "audio", "image", "gif"],
     "note": "Public posts with photos, GIFs, video or a mix."},
    {"name": "Facebook", "id": "facebook", "media": ["video", "audio", "image"],
     "note": "Public photos, photo posts, videos and reels. Many posts need an account."},
    {"name": "Pinterest", "id": "pinterest", "media": ["video", "image", "gif"],
     "note": "Single pins."},
    {"name": "TikTok", "id": "tiktok", "media": ["video"],
     "note": "Public videos, where the network allows the site. It sometimes shows a verification check. Photo posts are not supported."},
    {"name": "Tumblr", "id": "tumblr", "media": ["video", "image", "gif"],
     "note": "Posts with photos, GIFs or video. Photos come in the size Tumblr shows on the page."},
    {"name": "Bluesky", "id": "bluesky", "media": ["video", "image"], "note": "Posts with photos or video."},
    {"name": "Mastodon", "id": "mastodon", "media": ["video", "image"], "note": "Public posts on any server."},
    {"name": "Telegram", "id": "telegram", "media": ["video", "image"], "note": "Posts in public channels."},
    {"name": "LinkedIn", "id": "linkedin", "media": ["video", "audio"], "note": "Video in public posts."},
    {"name": "GIPHY, Tenor, Imgur", "id": "gifs", "media": ["gif", "video"], "note": "GIFs, and Imgur albums."},
    {"name": "Flickr", "id": "flickr", "media": ["image"], "note": "Public photos at up to 1024 pixels, the size Flickr shares openly."},
    {"name": "SoundCloud", "id": "soundcloud", "media": ["audio", "thumbnail"],
     "note": "Public tracks and sets. Go+ tracks are not available."},
    {"name": "Twitch, Kick", "id": "twitch", "media": ["video", "audio", "thumbnail"],
     "note": "Clips and public past broadcasts, not live channels."},
    {"name": "TED", "id": "ted", "media": ["video", "audio", "subtitles", "thumbnail"],
     "note": "Talks, with subtitles in many languages."},
    {"name": "Internet Archive", "id": "internetarchive", "media": ["video", "audio", "thumbnail"],
     "note": "Public items. Borrow-only items are not available."},
    {"name": "Wikimedia Commons", "id": "wikimediacommons", "media": ["video", "audio", "subtitles", "image"],
     "note": "Freely licensed files. Images need DROP_CONTACT to be set."},
    {"name": "BiliBili, PeerTube, Odysee, Coub, Loom", "id": "video", "media": ["video", "audio"], "note": "Public videos."},
    {"name": "BBC News, NBC News, Steam", "id": "pages", "media": ["video", "audio"], "note": "Videos on public pages, all of them at once or one by one."},
    {"name": "Direct links", "id": "direct", "media": ["video", "audio", "image", "gif"],
     "note": "Media files and HLS or DASH streams, such as .mp4, .mp3, .jpg or .m3u8."},
]

# Recognised, but not confirmed when this list was last checked.
UNTESTED = [
    {"name": "Snapchat Spotlight", "reason": "The one public link tried had no media any more."},
    {"name": "VK, OK.ru, Niconico, Mixcloud, CNN", "reason": "Links were read correctly, but no file was downloaded."},
    {"name": "Other sites", "reason": "yt-dlp recognises well over a thousand sites. Paste a link and DROP will tell you."},
]

UNSUPPORTED = [
    {"name": "Stories, highlights and WhatsApp statuses", "reason": "They are only shown to signed-in accounts. If one is yours, or you have permission, save it in the app and add the file to DROP."},
    {"name": "Netflix, Prime Video, Disney+, Max, Hulu, Apple TV+", "reason": "Protected by DRM."},
    {"name": "Spotify, Apple Music, Tidal, Deezer, Amazon Music", "reason": "Protected by DRM."},
    {"name": "Vimeo, Dailymotion, Bandcamp", "reason": "They only accept requests from real browsers, and DROP does not disguise itself as one."},
    {"name": "Reddit, Rumble, 9GAG", "reason": "They refuse automated requests that are not signed in."},
    {"name": "Private, members-only, purchased or age-restricted media", "reason": "Needs a signed-in account, which DROP does not accept."},
    {"name": "Live streams in progress", "reason": "They have no fixed length or size. Use the recording once it is published."},
    {"name": "Region-locked media", "reason": "DROP does not disguise your location."},
]

_DRM_SERVICES = {
    "netflix.com": "Netflix", "primevideo.com": "Prime Video", "disneyplus.com": "Disney+",
    "max.com": "Max", "hbomax.com": "Max", "hulu.com": "Hulu", "tv.apple.com": "Apple TV+",
    "music.apple.com": "Apple Music", "open.spotify.com": "Spotify", "spotify.com": "Spotify",
    "tidal.com": "Tidal", "deezer.com": "Deezer", "music.amazon.com": "Amazon Music",
    "peacocktv.com": "Peacock", "paramountplus.com": "Paramount+", "crunchyroll.com": "Crunchyroll",
    "hotstar.com": "Hotstar", "qobuz.com": "Qobuz",
}


_IMPORT = "If it is yours, or you have permission, save it in the app and add the file here."
# Links whose media is only ever shown to signed-in people. Saying so at once beats a confusing failure.
_RESTRICTED = [
    (r"(www\.|m\.)?instagram\.com/(stories/|s/)", "story", f"Instagram only shows stories and highlights to signed-in accounts. {_IMPORT}"),
    (r"(www\.|m\.|web\.)?facebook\.com/stories/", "story", f"Facebook only shows stories to signed-in accounts. {_IMPORT}"),
    (r"t\.me/\w+/s/\d+", "story", f"Telegram only shows stories inside its app. {_IMPORT}"),
    (r"((www|web|chat|api)\.)?whatsapp\.com/|wa\.me/", "story", f"WhatsApp statuses and chats are private to the app. {_IMPORT}"),
    (r"(www\.|m\.)?instagram\.com/(?!explore|reels?/|p/|tv/|share/)[\w.]+/?$", "profile", "This is a profile, not a post. Open the post you want and paste its link."),
    (r"(www\.)?threads\.(com|net)/@[\w.]+/?$", "profile", "This is a profile, not a post. Open the post you want and paste its link."),
    (r"(www\.|mobile\.)?(x|twitter)\.com/(?!home$|explore$)\w+/?$", "profile", "This is a profile, not a post. Open the post you want and paste its link."),
]


def restricted(host: str, path: str) -> tuple[str, str] | None:
    """(code, message) when a link can never work without signing in."""
    return next(((code, message) for pattern, code, message in _RESTRICTED if re.match(pattern, host + path)), None)


_SITE_NAMES = {
    "Youtube": "YouTube", "YoutubeTab": "YouTube", "YoutubePlaylist": "YouTube", "ArchiveOrg": "Internet Archive",
    "Soundcloud": "SoundCloud", "SoundcloudSet": "SoundCloud", "TwitchClips": "Twitch", "TwitchVod": "Twitch",
    "TedTalk": "TED", "Wikimedia": "Wikimedia Commons", "Twitter": "X", "FacebookReel": "Facebook",
    "KickClip": "Kick", "KickVOD": "Kick", "LBRY": "Odysee", "Odnoklassniki": "OK.ru", "TelegramEmbed": "Telegram",
}


def site_name(extractor: str | None, host: str | None) -> str | None:
    """A readable site name. Generic pages are named after their host."""
    if not extractor or extractor in ("Generic", "HTML5MediaEmbed"):
        return host
    if extractor.startswith("Twitter"):
        return "X"
    return _SITE_NAMES.get(extractor, extractor)


def blocked_service(host: str) -> str | None:
    for domain, name in _DRM_SERVICES.items():
        if host == domain or host.endswith(f".{domain}"):
            return name
    return None
