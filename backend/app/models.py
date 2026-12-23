"""Request bodies. Every option a client can send is an enum or a bounded number."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .media import CONTAINER_VIDEO

Containers = {
    "auto": ("original",),  # whatever suits each item: pictures as published, clips as MP4, GIFs as GIF, sound as MP3
    "video": ("mp4", "mkv", "webm", "mov", "gif"),
    "audio": ("mp3", "m4a", "aac", "opus", "flac", "wav", "original"),
    "image": ("jpg", "png", "webp", "original"),
    "subtitles": ("srt", "vtt"),
}
LOSSLESS = ("flac", "wav")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Options(_Strict):
    mode: Literal["auto", "video", "audio", "image", "subtitles"] = "video"
    container: str = "mp4"

    height: int | None = Field(None, ge=100, le=8640)
    video_codec: Literal["h264", "h265", "vp9", "av1"] | None = None
    audio_bitrate: Literal[64, 96, 128, 160, 192, 256, 320] | None = None
    compression: Literal["off", "light", "balanced", "strong", "target"] = "off"
    target_mb: float | None = Field(None, ge=1, le=4096)

    trim_start: float | None = Field(None, ge=0, le=86400)
    trim_end: float | None = Field(None, gt=0, le=86400)
    precise_trim: bool = True

    subtitles: list[str] = Field(default_factory=list, max_length=10)
    subtitle_format: Literal["srt", "vtt"] = "srt"
    embed_subtitles: bool = False
    thumbnail: bool = False
    embed_metadata: bool = True  # titles in video and audio, camera details in pictures

    embed_cover: bool = True
    normalize: bool = False
    sample_rate: Literal[22050, 44100, 48000] | None = None
    channels: Literal[1, 2] | None = None
    bit_depth: Literal[16, 24] | None = None

    frame_at: float | None = Field(None, ge=0, le=86400)
    image_max: Literal[640, 1280, 1920, 2560, 3840] | None = None
    image_width: int | None = Field(None, ge=16, le=8192)
    image_height: int | None = Field(None, ge=16, le=8192)
    keep_aspect: bool = True
    image_quality: int = Field(90, ge=10, le=100)

    @model_validator(mode="after")
    def _consistent(self) -> "Options":
        if self.container not in Containers[self.mode]:
            raise ValueError(f"{self.container} is not available for {self.mode}. Use one of: {', '.join(Containers[self.mode])}.")
        if self.mode == "video" and self.video_codec and self.video_codec not in CONTAINER_VIDEO.get(self.container, ()):
            raise ValueError(f"{self.video_codec.upper()} video cannot be stored in {self.container.upper()}.")
        self._check_audio()
        if self.mode != "image" and (self.image_width or self.image_height):
            raise ValueError("Picture sizes only apply to pictures.")
        if self.compression == "target" and self.target_mb is None:
            raise ValueError("Enter a target size in MB.")
        if self.compression == "target" and self.video_codec == "av1":
            raise ValueError("Target size is not available with AV1.")
        if self.trim_end is not None and self.trim_end <= (self.trim_start or 0):
            raise ValueError("The trim end must be after the start.")
        if any(len(s) > 40 for s in self.subtitles):
            raise ValueError("That subtitle language is not valid.")
        return self

    def _check_audio(self) -> None:
        processed = self.normalize or self.sample_rate or self.channels
        if self.mode != "audio":
            if processed or self.bit_depth:
                raise ValueError("Sound settings only apply to audio.")
            return
        if self.container == "original" and (processed or self.audio_bitrate):
            raise ValueError("Original audio is kept as it is. Choose another format to change it.")
        if self.container in LOSSLESS and self.audio_bitrate:
            raise ValueError(f"{self.container.upper()} is lossless, so it has no bitrate setting.")
        if self.container not in LOSSLESS and self.bit_depth:
            raise ValueError(f"Bit depth applies to FLAC and WAV, not {self.container.upper()}.")
        if self.container == "opus" and self.sample_rate:
            raise ValueError("OPUS always uses 48 kHz.")
        if self.container == "opus" and (self.audio_bitrate or 0) > 256:
            raise ValueError("OPUS goes up to 256 kbps.")


class ProbeRequest(_Strict):
    url: str = Field(max_length=4096)


class JobItem(_Strict):
    url: str | None = Field(None, max_length=4096)
    probe_id: str | None = Field(None, pattern=r"^[0-9a-f]{32}$")
    upload_id: str | None = Field(None, pattern=r"^[0-9a-f]{32}$")
    item: int | None = Field(None, ge=1, le=10000)
    picks: list[Annotated[int, Field(ge=1, le=1000)]] | None = Field(None, min_length=1, max_length=200)  # items of a post
    title: str | None = Field(None, max_length=500)

    @model_validator(mode="after")
    def _one_source(self) -> "JobItem":
        if bool(self.url) == bool(self.upload_id):
            raise ValueError("Each item needs either a link or an uploaded file.")
        return self


class JobsRequest(_Strict):
    items: list[JobItem] = Field(min_length=1, max_length=100)
    options: Options
