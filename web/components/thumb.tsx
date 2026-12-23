"use client";

import { FileText, Image as ImageIcon, ImagePlay, Images, ListVideo, Music, Video } from "lucide-react";
import { useState } from "react";

const ICONS = { video: Video, audio: Music, image: ImageIcon, subtitles: FileText, playlist: ListVideo, gif: ImagePlay, post: Images, auto: Images };

export function Thumb({ src, kind, className }: { src: string | null; kind: keyof typeof ICONS; className: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const Icon = ICONS[kind];
  return (
    <div className={`flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-field text-muted ${className}`}>
      {src && failed !== src
        // eslint-disable-next-line @next/next/no-img-element -- served by the local API, nothing to optimise
        ? <img src={src} alt="" className="size-full object-cover" onError={() => setFailed(src)} />
        : <Icon size={20} strokeWidth={1.5} aria-hidden />}
    </div>
  );
}
