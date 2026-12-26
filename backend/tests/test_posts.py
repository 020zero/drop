"""Reading posts: what each site's answer turns into. The samples keep the shape of real answers."""

import json
import sqlite3

import pytest

from app import platforms, posts
from app.errors import DropError, explain
from app.posts import Page
from app.security import validate_url

URL = "https://site.example/post/1"


def kinds(post):
    return [i["kind"] for i in post["items"]] if post else None


@pytest.mark.parametrize("url,reader", [
    ("https://www.instagram.com/p/Dg-5U5olx-D/?img_index=2", "read_instagram"), ("https://instagram.com/nasa/reel/Chunk8-jurw/", "read_instagram"),
    ("https://www.threads.net/@nasa/post/DgqUeutEh_9", "read_threads"), ("https://x.com/NASA/status/2090487779268407625/photo/1", "read_x"),
    ("https://twitter.com/i/web/status/910031516746514432", "read_x"), ("https://www.pinterest.co.uk/pin/some-title--142567144442228366/", "read_pinterest"),
    ("https://pinterest.com/pin/142567144442228366", "read_pinterest"), ("https://bsky.app/profile/did:plc:abc/post/3myx7vphq3s2j", "read_bluesky"),
    ("https://www.facebook.com/photo/?fbid=123&set=a.1", "read_facebook"), ("https://www.facebook.com/NASA/posts/pfbid0abc", "read_facebook"),
    ("https://nasa.tumblr.com/post/154206152809/cool", "read_tumblr"), ("https://www.tumblr.com/nasa/154206152809", "read_tumblr"),
    ("https://giphy.com/gifs/cat-3o7btPCcdNniyf0ArS", "read_gif_page"), ("https://tenor.com/view/cat-gif-1", "read_gif_page"),
    ("https://imgur.com/a/iX265HX", "read_imgur"), ("https://imgur.com/gallery/some-title-iX265HX", "read_imgur"), ("https://imgur.com/A61SaA1", "read_imgur"),
    ("https://www.flickr.com/photos/nasa/52259221868/in/pool", "read_flickr"), ("https://t.me/durov/43", "read_telegram"),
    ("https://mastodon.social/@astropic/117829612843642689", "read_mastodon"),
    # yt-dlp's own ground
    ("https://www.youtube.com/watch?v=abc", None), ("https://www.youtube.com/shorts/abc", None), ("https://www.facebook.com/reel/1195289147628387", None),
    ("https://www.tiktok.com/@user/video/7093444807096327263", None), ("https://x.com/i/spaces/1abc", None), ("https://i.imgur.com/A61SaA1.jpg", None),
    ("https://evil.example/www.instagram.com/p/abc/", None), ("https://notinstagram.com/p/abc/", None), ("https://64.media.tumblr.com/post/123456", None),
])
def test_each_link_reaches_the_right_reader(url, reader):
    found = posts.reader_for(url)
    assert (found[0].__name__ if found else None) == reader


@pytest.mark.parametrize("url,code", [
    ("https://www.instagram.com/stories/nasa/123/", "story"), ("https://www.instagram.com/stories/highlights/1/", "story"), ("https://www.facebook.com/stories/1/2", "story"),
    ("https://web.whatsapp.com/", "story"), ("https://t.me/durov/s/12", "story"), ("https://www.instagram.com/nasa/", "profile"),
    ("https://www.threads.com/@nasa", "profile"), ("https://x.com/NASA", "profile"),
])
def test_links_that_need_an_account_are_refused_with_a_way_forward(url, code):
    with pytest.raises(DropError) as error:
        validate_url(url, resolve=False)
    assert error.value.code == code and ("add the file here" in error.value.message or "paste its link" in error.value.message)


@pytest.mark.parametrize("url", ["https://www.instagram.com/p/abc/", "https://www.instagram.com/reel/abc", "https://x.com/NASA/status/1",
                                 "https://www.facebook.com/story.php?story_fbid=1&id=2", "https://www.threads.com/@nasa/post/abc", "https://t.me/durov/43"])
def test_public_posts_are_not_refused(url):
    assert validate_url(url, resolve=False)


def test_instagram_items():
    image = {"media_type": 1, "original_width": 1440, "original_height": 1080,
             "image_versions2": {"candidates": [{"url": "https://c/full.jpg?stp=dst-jpg_e35"}, {"url": "https://c/s.jpg?stp=s640x640"}, {"url": "https://c/t.jpg?stp=s150x150"}]}}
    item = posts.instagram_item(image, {"formats": []})
    assert (item["kind"], item["url"], item["thumb"], item["width"]) == ("image", "https://c/full.jpg?stp=dst-jpg_e35", "https://c/s.jpg?stp=s640x640", 1440)
    assert posts.instagram_item({**image, "media_type": 2}, {"formats": []}) is None  # a withheld clip must not turn into its cover
    assert posts.instagram_item({**image, "media_type": 2}, {"formats": [{"url": "https://c/v.mp4", "ext": "mp4"}]})["kind"] == "video"


THREADS = """<div class="AvatarContainer"><img src="https://c/avatar.jpg"></div>
<span class="TextContentContainer"><span class="BodyTextContainer"><span>Stargaze with us!</span></span></span>
<div class="MediaScrollContainerFull MediaScrollContainer"><div class="MediaContainer">
<div class="MediaScrollImageContainer"><img src="https://c/1.jpg"></div>
<div class="MediaScrollImageContainer"><video controls="1"><source src="https://c/2.mp4"></video></div></div></div>
<div class="QuotePostContainer"><div class="SingleInnerMediaContainer"><img src="https://c/someone-else.jpg"></div></div>"""


def test_threads_takes_the_posts_own_media_only():
    post = posts.parse_threads(Page(THREADS), URL, "nasa")
    assert kinds(post) == ["image", "video"] and post["title"] == "Stargaze with us!" and post["items"][0]["url"] == "https://c/1.jpg"
    assert posts.parse_threads(Page('<div class="AvatarContainer"><img src="https://c/a.jpg"></div>'), URL, "nasa") is None


def test_x_photos_gifs_and_mixed_posts():
    photo = {"type": "photo", "media_url_https": "https://pbs.twimg.com/media/A.jpg", "original_info": {"width": 2888, "height": 1997}}
    gif = {"type": "animated_gif", "media_url_https": "https://p/t.jpg", "video_info": {"variants": [{"content_type": "video/mp4", "url": "https://v/g.mp4"}]}}
    video = {"type": "video", "media_url_https": "https://p/v.jpg", "video_info": {"duration_millis": 4000, "variants": [
        {"content_type": "application/x-mpegURL", "url": "https://v/x.m3u8"}, {"content_type": "video/mp4", "bitrate": 832000, "url": "https://v/vid/480x360/a.mp4"},
        {"content_type": "video/mp4", "bitrate": 2176000, "url": "https://v/vid/1280x720/b.mp4"}]}}

    def read(*media):
        return posts.parse_x({"full_text": "Hello https://t.co/abc", "user": {"name": "NASA"}, "extended_entities": {"media": list(media)}}, URL)

    assert read(photo)["items"][0]["url"].endswith("A.jpg?name=orig") and read(photo)["title"] == "Hello"
    assert kinds(read(photo, gif, video)) == ["image", "gif", "video"]
    assert [f["height"] for f in read(photo, video)["items"][1]["info"]["formats"]] == [360, 720]
    assert read(gif)["items"][0]["info"]["formats"][0]["acodec"] == "none"
    assert read(video) is None and read() is None  # left to yt-dlp


def test_pinterest_pins():
    def images(url):
        return {"orig": {"url": url, "width": 1000, "height": 1014}, "474x": {"url": "https://i/474.jpg", "width": 474, "height": 480}}

    assert kinds(posts.parse_pin({"images": images("https://i/a.png")}, URL)) == ["image"]
    assert kinds(posts.parse_pin({"images": images("https://i/a.gif"), "embed": {"src": "https://i/a.gif"}}, URL)) == ["gif"]
    assert posts.parse_pin({"images": images("https://i/a.jpg"), "videos": {"video_list": {}}}, URL) is None
    assert posts.parse_pin({"images": images("https://i/a.jpg"), "embed": {"src": "https://www.youtube.com/embed/x"}}, URL) is None
    slides = {"carousel_data": {"carousel_slots": [{"images": images("https://i/1.jpg")}, {"images": images("https://i/2.jpg")}]}, "images": images("https://i/1.jpg")}
    assert [i["url"] for i in posts.parse_pin(slides, URL)["items"]] == ["https://i/1.jpg", "https://i/2.jpg"]


def test_bluesky_and_mastodon():
    images = {"$type": "app.bsky.embed.images#view", "images": [{"fullsize": "https://cdn/1", "thumb": "https://cdn/t1", "alt": "A", "aspectRatio": {"width": 4, "height": 3}}] * 2}
    thread = {"thread": {"post": {"author": {"handle": "a.b"}, "record": {"text": "Hi\nthere"}, "embed": images}}}
    assert kinds(posts.parse_bluesky(thread, URL)) == ["image", "image"]
    thread["thread"]["post"]["embed"] = {"$type": "app.bsky.embed.recordWithMedia#view", "media": images}
    assert posts.parse_bluesky(thread, URL)["title"] == "Hi"
    thread["thread"]["post"]["embed"] = {"external": {"uri": "https://media.tenor.com/abc/cat.gif?hh=1", "title": "cat"}}
    assert kinds(posts.parse_bluesky(thread, URL)) == ["gif"]
    thread["thread"]["post"]["embed"] = {"external": {"uri": "https://example.com/story.gif"}}
    assert posts.parse_bluesky(thread, URL) is None  # an ordinary link card
    status = {"content": "<p>Clear &amp; bright</p>", "account": {"username": "u"}, "media_attachments": [
        {"type": "image", "url": "https://m/a.png"}, {"type": "gifv", "url": "https://m/b.mp4"}, {"type": "video", "url": "https://m/c.mp4"}, {"type": "audio", "url": "https://m/d.mp3"}]}
    post = posts.parse_mastodon(status, URL)
    assert kinds(post) == ["image", "gif", "video", "audio"] and post["title"] == "Clear & bright"


def test_tumblr_photosets_inline_gifs_and_video():
    assert kinds(posts.parse_tumblr({"posts": [{"photos": [{"photo-url-1280": "https://64.media.tumblr.com/a.jpg"}, {"photo-url-1280": "https://64.media.tumblr.com/b.gif"}]}]}, URL)) == ["image", "gif"]
    body = ('<img src="https://64.media.tumblr.com/x/s640x960/a.gif" srcset="https://64.media.tumblr.com/x/s100x200/s.gif 100w, https://64.media.tumblr.com/x/s640x960/a.gif 640w" '
            'data-orig-width="1280" data-orig-height="720"><img src="https://tracker.example/p.gif">')
    (item,) = posts.parse_tumblr({"posts": [{"regular-body": body, "regular-title": "T"}]}, URL)["items"]
    assert (item["url"], item["width"], item["height"]) == ("https://64.media.tumblr.com/x/s640x960/a.gif", 640, 360)
    player = '<video poster="https://64.media.tumblr.com/p.jpg"><source src="https://va.media.tumblr.com/tumblr_1.mp4" type="video/mp4"></video>'
    assert kinds(posts.parse_tumblr({"posts": [{"video-player": player}]}, URL)) == ["video"]


def test_facebook_reads_the_linked_post_and_not_its_neighbours():
    def photo(number, **sizes):
        return {"__typename": "Photo", "id": number, **{k: {"uri": f"https://f/{number}-{w}.jpg", "width": w, "height": w} for k, w in sizes.items()}}

    page = {"data": {"node_v2": {"attachments": [{"styles": {"attachment": {"all_subattachments": {"nodes": [
        {"media": photo("1", image=590, viewer_image=1920)}, {"media": photo("2", image=590, viewer_image=1448)}]}}}}]},
        "recent_posts": [{"attachments": [{"styles": {"attachment": {"media": photo("9", photo_image=960)}}}]}]}}
    media = posts.facebook_media([page])
    assert [m["id"] for m in media] == ["1", "2"]
    assert posts._fb_picture(media[0])["url"] == "https://f/1-1920.jpg"
    assert posts.facebook_photo([page], "9") is None and posts.facebook_photo([{"x": [photo("7", image=2048)]}], "7")["id"] == "7"


def test_facebook_fetches_the_full_size_of_a_single_photo():
    def page(record):
        return f'<meta property="og:title" content="NASA"><script type="application/json" data-sjs>{json.dumps(record)}</script>'

    small = {"__typename": "Photo", "id": "7", "photo_image": {"uri": "https://f/s.jpg", "width": 526, "height": 520}, "viewer_image": {"width": 2000, "height": 1978}}
    full = {"__typename": "Photo", "id": "7", "image": {"uri": "https://f/full.jpg", "width": 2000, "height": 1978}}
    answers = {"https://www.facebook.com/NASA/posts/1": page({"node_v2": {"attachments": [{"styles": {"attachment": {"media": small}}}]}}),
               "https://www.facebook.com/photo/?fbid=7": page({"x": full})}
    post = posts.read(posts.Web(answers.__getitem__, lambda: None), "https://www.facebook.com/NASA/posts/1")
    assert [i["url"] for i in post["items"]] == ["https://f/full.jpg"]


def test_imgur_telegram_gif_pages_and_oembed():
    data = {"title": "Set", "media": [{"id": "a", "type": "image", "url": "https://i.imgur.com/a.jpeg"},
                                      {"id": "b", "type": "video", "url": "https://i.imgur.com/b.mp4", "metadata": {"has_sound": False, "is_looping": True}},
                                      {"id": "c", "type": "video", "url": "https://i.imgur.com/c.mp4", "metadata": {"has_sound": True}}]}
    assert kinds(posts.parse_imgur(data, URL)) == ["image", "gif", "video"]
    page = Page('<a class="tgme_widget_message_owner_name"><span>Pavel</span></a><a class="tgme_widget_message_photo_wrap" style="width:1px;background-image:url(\'https://cdn/x.jpg\')"></a>'
                '<div class="tgme_widget_message_text">Castle</div>')
    post = posts.parse_telegram(page, URL, "durov")
    assert kinds(post) == ["image"] and (post["uploader"], post["title"]) == ("Pavel", "Castle")
    head = '<meta property="og:title" content="Figure It Out GIF by CBC - Find &amp; Share on GIPHY"><meta property="og:image" content="https://g/a.webp"><meta property="og:image" content="https://g/a.gif">'
    post = posts.parse_gif_page(Page(head), URL, "GIPHY")
    assert kinds(post) == ["gif"] and post["title"] == "Figure It Out"
    assert posts.parse_oembed({"type": "photo", "url": "/p.jpg", "title": "T"}, URL)["items"][0]["url"] == "https://site.example/p.jpg"
    assert posts.parse_oembed({"type": "video", "html": "<iframe>"}, URL) is None


def test_titles_and_login_pages():
    assert posts.first_line("\n  Peering in \nmore") == "Peering in"
    assert len(posts.first_line("word " * 60)) <= 101
    assert posts.unwrap("https://m.facebook.com/login/?next=https%3A%2F%2Fwww.facebook.com%2FNASA%2Fposts%2F1") == "https://www.facebook.com/NASA/posts/1"
    assert platforms.site_name("TwitterBroadcast", "x.com") == "X"


@pytest.mark.parametrize("link,code", [("https://www.facebook.com/share/r/15JaCNTNva/", "login_required"), ("https://fb.watch/9WktuN9j-z/", "login_required"),
                                       ("https://t.co/abc", "unsupported"), ("https://pin.it/abc", "unsupported")])
def test_a_shared_link_that_leads_nowhere_without_an_account(tmp_path, monkeypatch, link, code):
    from io import BytesIO

    from test_outputs import make_worker
    from yt_dlp.networking.common import Response
    from yt_dlp.networking.exceptions import HTTPError

    def answer(request):  # the one shows a login page, the other sends visitors to it in circles
        if "fb.watch" in link or "pin.it" in link:
            raise HTTPError(Response(BytesIO(), f"{link}/login/?next={link}", {}, 302), redirect_loop=True)
        return Response(BytesIO(), link, {})
    def nothing(url): raise DropError(*explain(f"Unsupported URL: {url}"))

    worker = make_worker(tmp_path)
    monkeypatch.setattr(worker.ydl, "urlopen", answer)
    monkeypatch.setattr(worker, "extract", nothing)
    monkeypatch.setattr(posts, "read", lambda web, url: None)
    monkeypatch.setattr(posts, "declared", lambda web, url: None)
    with pytest.raises(DropError) as refused:
        worker.read(link)
    assert refused.value.code == code


# -- through the whole application ---------------------------------------------------------

def test_a_page_with_several_files(drop, site):
    media = drop.probe(f"{site}/gallery.html")
    assert media["kind"] == "post" and [e["kind"] for e in media["entries"]] == ["video", "video"] and media["qualities"]
    item = {"url": f"{site}/gallery.html", "probe_id": media["probe_id"]}
    job, files = drop.run(item, mode="auto", container="original")
    assert len(files) == 2 and all(f.suffix == ".mp4" for f in files) and "- 01" in files[0].name
    _, (one,) = drop.run({**item, "picks": [2]}, mode="video", container="mp4")
    assert "- 02" in one.name
    job, (sound,) = drop.run(item, mode="audio", container="mp3")  # the second clip is silent
    assert sound.suffix == ".mp3" and any("Item 2" in w for w in job["warnings"])
    assert drop.fail({**item, "picks": [9]}, mode="auto", container="original")["error_code"] == "not_found"


def test_all_files_as_one_zip(drop, site):
    import io
    import zipfile

    job, files = drop.run({"url": f"{site}/gallery.html"}, mode="auto", container="original")
    response = drop.client.get(f"/api/jobs/{job['id']}/archive")
    bundle = zipfile.ZipFile(io.BytesIO(response.content))
    assert response.headers["content-type"] == "application/zip" and bundle.testzip() is None
    assert {n: bundle.getinfo(n).file_size for n in bundle.namelist()} == {f.name: f.stat().st_size for f in files}
    assert drop.client.get(f"/api/jobs/{'0' * 32}/archive").status_code == 404


def test_picks_survive_a_retry(drop, site):
    job, _ = drop.run({"url": f"{site}/gallery.html", "picks": [2]}, mode="auto", container="original")
    drop.client.post(f"/api/jobs/{job['id']}/retry")
    again = drop.wait(job["id"])
    assert again["status"] == "done" and [f["name"] for f in again["files"]] == [f["name"] for f in job["files"]]


def test_a_declared_photo_but_not_an_articles_picture(drop, site):
    media = drop.probe(f"{site}/photo.html")
    assert (media["kind"], media["title"], media["uploader"], media["image"]["width"]) == ("image", "A declared photo", "Ann", 1600)
    _, (path,) = drop.run({"url": f"{site}/photo.html"}, mode="auto", container="original")
    assert path.suffix == ".png"
    assert drop.probe_error(f"{site}/article.html") == "unsupported"


def test_an_item_cannot_point_into_the_private_network(drop, site):
    assert drop.probe_error(f"{site}/trap.html") == "blocked_address"
    assert drop.fail({"url": f"{site}/trap.html"}, mode="auto", container="original")["error_code"] == "blocked_address"


@pytest.mark.parametrize("name,ext", [("tone.mp3", ".mp3"), ("clip.mp4", ".mp4"), ("photo.png", ".png"), ("moving.gif", ".gif")])
def test_automatic_choice_for_plain_links(drop, site, name, ext):
    _, (path,) = drop.run({"url": f"{site}/{name}"}, mode="auto", container="original")
    assert path.suffix == ext


def test_segmented_streams_keep_picture_and_sound_apart(drop, site):
    """yt-dlp's own choice of formats once made both tracks land in the same file."""
    from app import media

    _, (path,) = drop.run({"url": f"{site}/stream.mpd"}, mode="video", container="mp4")
    result = media.probe(drop.settings.ffprobe, path)
    assert result.vcodec == "h264" and result.acodec == "aac" and result.duration > 2
    _, (path,) = drop.run({"url": f"{site}/stream.mpd"}, mode="audio", container="mp3")
    assert path.suffix == ".mp3"


def test_a_short_loop_with_a_whole_song_ends_with_the_picture():
    from app import media

    video = media.Source(vcodec="h264", width=640, height=360, duration=4.6, size=1)
    song = media.Source(acodec="mp3", duration=294, size=1)
    command = media.plan_video(video, song, {"container": "mp4"}, inputs=["v", "a"], subtitles=[], meta={}).passes[0]
    assert command.count("4.600") == 2
    song.duration = 5
    assert "-t" not in media.plan_video(video, song, {"container": "mp4"}, inputs=["v", "a"], subtitles=[], meta={}).passes[0]


def test_gifs(drop, site, site_dir):
    assert drop.upload(site_dir / "moving.gif")["kind"] == "gif" and drop.upload(site_dir / "still.gif")["kind"] == "image"
    from app import media

    def made(item, **options):
        _, (path,) = drop.run(item, mode="video", **options)
        return media.probe(drop.settings.ffprobe, path)

    gif = made({"url": f"{site}/short.mp4"}, container="gif")
    assert gif.vcodec == "gif" and gif.width == 320 and 2.5 < gif.duration < 3.5
    cut = made({"url": f"{site}/clip.mp4"}, container="gif", height=240, trim_start=1, trim_end=2)
    assert cut.height == 240 and 0.8 < cut.duration < 1.2
    assert made({"url": f"{site}/moving.gif"}, container="mp4").vcodec == "h264"


def test_history_from_before_posts_still_opens(tmp_path):
    from app.db import Database, _SCHEMA

    old = sqlite3.connect(tmp_path / "old.sqlite3")
    old.executescript(_SCHEMA.replace("    picks TEXT NOT NULL DEFAULT 'null',\n", ""))
    old.execute("INSERT INTO jobs (id, title, options, status, created_at) VALUES ('a', 'Old', '{}', 'done', 1)")
    old.commit()
    old.close()
    db = Database(tmp_path / "old.sqlite3")
    assert db.get("a")["title"] == "Old" and db.get("a")["picks"] is None
    db.close()
