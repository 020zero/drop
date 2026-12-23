"use client";

import { CODEC_NAMES, languageName } from "@/lib/format";
import { codecsFor, settingsFor, type Capabilities, type Choice, type Draft } from "@/lib/outputs";
import type { Codec, Compression, Media } from "@/lib/types";
import { Checkbox, Row, Segmented } from "./fields";
import { Select } from "./select";
import { Trim } from "./trim";

const COMPRESSION: Choice<Compression>[] = [
  { value: "off", label: "Off" }, { value: "light", label: "Light" }, { value: "balanced", label: "Balanced" },
  { value: "strong", label: "Strong" }, { value: "target", label: "Target size" },
];
const RATES: Choice<number | null>[] = [{ value: null, label: "Same as source" }, { value: 48000, label: "48 kHz" }, { value: 44100, label: "44.1 kHz", detail: "CD" }, { value: 22050, label: "22.05 kHz", detail: "speech" }];
const CHANNELS: Choice<number | null>[] = [{ value: null, label: "Same as source" }, { value: 2, label: "Stereo" }, { value: 1, label: "Mono" }];
const NARROW = "w-full sm:w-52";

function Pixels({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (value: string) => void; placeholder: string }) {
  return (
    <input type="text" inputMode="numeric" aria-label={label} value={value} placeholder={placeholder} autoComplete="off" maxLength={4}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, ""))} className="control w-24 px-3 placeholder:text-muted" />
  );
}

/** The advanced settings for the chosen format. Which ones apply is decided in lib/outputs.ts. */
export function OptionsSheet({ draft, caps, set, media, onSubtitlesOnly, watch }: {
  watch: boolean;
  draft: Draft; caps: Capabilities; set: (change: Partial<Draft>) => void; media: Media | null; onSubtitlesOnly: () => void;
}) {
  const on = settingsFor(draft, caps);
  const audio = draft.mode === "audio";
  const picture = media?.image?.width && (caps.kind === "image" || draft.source === "thumbnail") ? media.image : null;
  const mine = typeof navigator === "undefined" ? "en" : navigator.language.slice(0, 2);
  const isMine = (lang: string) => Number(lang.slice(0, 2) === mine);
  // Published subtitles first, then the reader's own language, then alphabetical.
  const subtitles = !on.has("subtitles") ? [] : (media?.subtitles ?? [])
    .map((s) => ({ ...s, name: languageName(s.lang, s.name) }))
    .sort((a, b) => Number(a.auto) - Number(b.auto) || isMine(b.lang) - isMine(a.lang) || a.name.localeCompare(b.name));
  const codecs = codecsFor(draft.format, caps);
  const play = watch || draft.trimStart || draft.trimEnd ? media?.local?.play : null;

  return (
    <div>
      {on.has("trim") && (
        <Row label="Trim">
          <Trim duration={media?.duration ?? null} start={draft.trimStart} end={draft.trimEnd} precise={draft.preciseTrim} showPrecise={!audio && draft.format !== "gif"} onChange={set} watch={play} sound={caps.kind === "audio"} />
        </Row>
      )}
      {on.has("codec") && (
        <Row label="Video codec" hint={draft.codec ? "Converting can take a while on long or high-resolution video." : undefined}>
          <Select className={NARROW} label="Video codec" value={draft.codec} onChange={(codec) => set({ codec, ...(codec === "av1" && draft.compression === "target" ? { compression: "off" as const } : {}) })}
            options={[{ value: null as Codec | null, label: "Keep original" }, ...codecs.map((c) => ({ value: c as Codec | null, label: CODEC_NAMES[c] }))]} />
        </Row>
      )}
      {on.has("audioBitrate") && (
        <Row label="Sound">
          <Select className={NARROW} label="Sound bitrate" value={draft.audioBitrate} onChange={(audioBitrate) => set({ audioBitrate })}
            options={[{ value: null as number | null, label: "Keep original" }, ...[320, 256, 192, 128, 96].map((rate) => ({ value: rate as number | null, label: `${rate} kbps`, detail: caps.sourceBitrate && rate > caps.sourceBitrate * 1.15 ? "above source" : undefined }))]} />
        </Row>
      )}
      {on.has("compression") && (
        <Row label="Compression" hint={draft.compression !== "off" ? "Makes a smaller file by converting the video." : undefined}>
          <div className="flex flex-wrap items-center gap-3">
            <Select className={NARROW} label="Compression" value={draft.compression} onChange={(compression) => set({ compression })}
              options={COMPRESSION.filter((c) => c.value !== "target" || draft.codec !== "av1")} />
            {draft.compression === "target" && (
              <label className="flex items-center gap-2 text-sm text-muted">
                <input type="text" inputMode="decimal" value={draft.targetMb} onChange={(e) => set({ targetMb: e.target.value.replace(/[^\d.]/g, "") })} aria-label="Target size in megabytes" className="control w-24 px-3" />
                MB
              </label>
            )}
          </div>
        </Row>
      )}
      {subtitles.length > 0 && (
        <Row label="Subtitles">
          <>
            <ul className="grid max-h-44 gap-x-4 overflow-y-auto rounded-[10px] border border-line bg-field px-3 py-1 sm:grid-cols-2">
              {subtitles.map((s) => (
                <li key={s.lang}>
                  <Checkbox checked={draft.subtitles.includes(s.lang)} disabled={!draft.subtitles.includes(s.lang) && draft.subtitles.length >= 10}
                    onChange={(add) => set({ subtitles: add ? [...draft.subtitles, s.lang] : draft.subtitles.filter((l) => l !== s.lang) })}>
                    <span className="block truncate">{s.name}{s.auto && <span className="text-muted"> (automatic)</span>}</span>
                  </Checkbox>
                </li>
              ))}
            </ul>
            {draft.subtitles.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <Segmented label="Subtitle format" value={draft.subtitleFormat} onChange={(subtitleFormat) => set({ subtitleFormat })}
                  options={[{ value: "srt", label: "SRT" }, { value: "vtt", label: "VTT" }]} />
                <Checkbox checked={draft.embedSubtitles} onChange={(embedSubtitles) => set({ embedSubtitles })}>Put inside the video file</Checkbox>
                <button type="button" onClick={onSubtitlesOnly} className="control px-3 sm:ml-auto">Get subtitles only</button>
              </div>
            )}
          </>
        </Row>
      )}
      {on.has("normalize") && (
        <Row label="Volume">
          <Checkbox checked={draft.normalize} onChange={(normalize) => set({ normalize })}>Even out the volume to the level streaming services use</Checkbox>
        </Row>
      )}
      {(on.has("sampleRate") || on.has("channels")) && (
        <Row label="Sound" hint={["flac", "wav"].includes(draft.format) ? "Lossless keeps what the source has. It cannot bring back detail that a compressed source lost." : undefined}>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-3">
            {on.has("sampleRate") && <Select className="min-w-0 sm:w-44" label="Sample rate" value={draft.sampleRate} onChange={(sampleRate) => set({ sampleRate })} options={RATES} />}
            {on.has("channels") && <Select className="min-w-0 sm:w-44" label="Channels" value={draft.channels} onChange={(channels) => set({ channels })} options={CHANNELS} />}
          </div>
        </Row>
      )}
      {on.has("source") && draft.source === "frame" && (
        <Row label="Frame from" hint="The video is read at this quality first, then the frame is taken from it.">
          <Select className={NARROW} label="Frame quality" value={draft.frameHeight} onChange={(frameHeight) => set({ frameHeight })}
            options={[{ value: null as number | null, label: "Best available" }, ...caps.heights.map((q) => ({ value: q.height as number | null, label: `${q.height}p` }))]} />
        </Row>
      )}
      {on.has("resize") && (
        <Row label="Resize" hint={draft.width || draft.height ? draft.keepAspect ? "Fits inside this size. Smaller pictures are never enlarged." : "Stretches the picture to exactly this size." : undefined}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Pixels label="Width in pixels" value={draft.width} placeholder={picture ? String(picture.width) : "Width"} onChange={(width) => set({ width })} />
            <span aria-hidden className="text-sm text-muted">×</span>
            <Pixels label="Height in pixels" value={draft.height} placeholder={picture ? String(picture.height) : "Height"} onChange={(height) => set({ height })} />
            <span className="sm:ml-2"><Checkbox checked={draft.keepAspect} onChange={(keepAspect) => set({ keepAspect })}>Keep proportions</Checkbox></span>
          </div>
        </Row>
      )}
      {on.has("details") && (
        <Row label="Privacy">
          <Checkbox checked={draft.details} onChange={(details) => set({ details })}>Keep camera and location details in the file</Checkbox>
        </Row>
      )}
      {(on.has("metadata") || on.has("artwork") || on.has("thumbnail")) && (
        <Row label="Extras">
          {on.has("metadata") && <Checkbox checked={draft.metadata} onChange={(metadata) => set({ metadata })}>Keep the title, artist and other tags</Checkbox>}
          {on.has("artwork") && <Checkbox checked={draft.artwork} onChange={(artwork) => set({ artwork })}>Put the cover art in the file</Checkbox>}
          {on.has("thumbnail") && <Checkbox checked={draft.thumbnail} onChange={(thumbnail) => set({ thumbnail })}>Save the thumbnail as a separate image</Checkbox>}
        </Row>
      )}
    </div>
  );
}
