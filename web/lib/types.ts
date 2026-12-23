export type Mode = "video" | "audio" | "image";
export type Codec = "h264" | "h265" | "vp9" | "av1";
export type Compression = "off" | "light" | "balanced" | "strong" | "target";

export interface Subtitle { lang: string; name: string; auto: boolean }
export interface Quality { height: number; fps: number | null; codecs: string[]; size: number | null }
export type ItemKind = "video" | "audio" | "image" | "gif";
export interface Entry {
  title: string;
  duration: number | null;
  /** Playlists: where the item lives. */
  url: string | null;
  item: number | null;
  /** Posts: the item's place in the post, and what it is. */
  pick?: number;
  kind?: ItemKind;
  width?: number | null;
  height?: number | null;
  thumbnail?: boolean;
  /** Files added from this computer. */
  upload_id?: string;
  probe_id?: string;
}

export interface Media {
  probe_id: string;
  upload_id?: string;
  url: string | null;
  kind: ItemKind | "playlist" | "post";
  title: string;
  uploader: string | null;
  site: string | null;
  duration: number | null;
  thumbnail: boolean;
  qualities: Quality[];
  audio: { bitrate: number | null; codec: string | null; size: number | null } | null;
  image: { width: number | null; height: number | null; format: string | null; size: number | null } | null;
  subtitles: Subtitle[];
  entries?: Entry[];
  total?: number;
  /** Read and converted inside the page, which cannot do everything a server can. */
  local?: { codecs: Codec[]; /** The file itself, to watch while trimming. */ play: string | null };
  /** Something the reader should know, such as items the site holds back. */
  note?: string | null;
}

export interface JobOptions {
  mode: Mode | "subtitles" | "auto";
  container: string;
  height?: number | null;
  video_codec?: Codec | null;
  audio_bitrate?: number | null;
  compression?: Compression;
  target_mb?: number | null;
  trim_start?: number | null;
  trim_end?: number | null;
  precise_trim?: boolean;
  subtitles?: string[];
  subtitle_format?: "srt" | "vtt";
  embed_subtitles?: boolean;
  thumbnail?: boolean;
  embed_metadata?: boolean;
  frame_at?: number | null;
  image_max?: number | null;
  image_width?: number | null;
  image_height?: number | null;
  keep_aspect?: boolean;
  embed_cover?: boolean;
  normalize?: boolean;
  sample_rate?: number | null;
  channels?: number | null;
  bit_depth?: number | null;
  image_quality?: number;
}

export interface JobFile { position: number; name: string; size: number; kind: "media" | "subtitle" | "thumbnail" }

export interface Job {
  id: string;
  /** Set in the browser, so a row keeps its place when the server's answer replaces it. */
  key?: string;
  url: string | null;
  title: string;
  uploader: string | null;
  site: string | null;
  duration: number | null;
  options: JobOptions;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  error_code: string | null;
  error_message: string | null;
  warnings: string[];
  has_thumb: boolean;
  files_available: boolean;
  created_at: number;
  finished_at: number | null;
  expires_at: number | null;
  files: JobFile[];
  progress: {
    phase: "starting" | "loading" | "downloading" | "subtitles" | "converting" | "finishing";
    percent: number | null;
    received?: number | null;
    total?: number | null;
    speed?: number | null;
    eta?: number | null;
    item?: number;
    count?: number;
  } | null;
}

export interface JobItem { url?: string; upload_id?: string; probe_id?: string; item?: number | null; picks?: number[]; title?: string }

export interface Health {
  ready: boolean;
  abuse_contact: string | null;
  versions: { yt_dlp: string | null; ffmpeg: string | null; node: string | null };
  limits: { max_file_mb: number; max_duration_minutes: number; retention_hours: number; max_queue: number; max_playlist: number };
}

export interface Platforms {
  supported: { name: string; id: string; media: string[]; note: string }[];
  untested: { name: string; reason: string }[];
  unsupported: { name: string; reason: string }[];
}
