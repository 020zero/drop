"use client";

import { ArrowDown, ArrowRight, ChevronDown, ClipboardPaste, FileUp, Headphones, Image as ImageIcon, Link2, LoaderCircle, Video } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { APP, native, SHARED } from "@/lib/app";
import { engine } from "@/lib/engine";
import { ApiError, isAbort, messageOf } from "@/lib/engine/types";
import { parseLinks } from "@/lib/format";
import { greysOut, hasPicker, MEDIA, pickFiles } from "@/lib/pick";
import {
  capabilitiesOf, changedSettings, CUSTOM, DEFAULT_DRAFT, draftProblem, fit, forgetMedia, formatsFor, loadDraft, MODES, qualitiesFor, saveDraft, startFor, toOptions, withFormat, withMode,
  type Capabilities, type Draft,
} from "@/lib/outputs";
import { WEB } from "@/lib/hosted";
import { useQueueActions } from "@/lib/queue";
import type { Codec, Entry, ItemKind, JobItem, JobOptions, Media, Mode } from "@/lib/types";
import { Checkbox, Segmented } from "./fields";
import { LinkHandoff, readHandoff } from "./handoff";
import { OptionsSheet } from "./options-sheet";
import { BatchPreview, MediaPreview, PlaylistPreview, PostPreview, PreviewError, PreviewSkeleton } from "./preview";
import { Select } from "./select";
import { FramePicker, TimeField } from "./trim";

type Source =
  | { state: "empty" }
  | { state: "loading"; label: string; percent?: number }
  | { state: "ready"; media: Media }
  | { state: "error"; message: string; retry?: () => void; /** Only DROP on a computer can read it. */ app?: boolean };

/** The name of the site when a link needs DROP on a computer. */
const needsApp = (link: string) => engine.needsApp?.(link) ?? null;
const ICON = { size: 16, strokeWidth: 1.75, "aria-hidden": true } as const;
const AUTO: JobOptions = { mode: "auto", container: "original" };
const MODE_ICONS = { video: Video, audio: Headphones, image: ImageIcon };
/** Which items of a mixed post belong to each category. */
const FROM: Record<Mode, ItemKind[]> = { video: ["video", "gif"], audio: ["video", "audio"], image: ["image"] };

// What was read stays valid while the server keeps its preview, which is half an hour.
const FRESH_FOR = 20 * 60_000;
const read = new Map<string, { media: Media; at: number }>();
const known = (url: string) => { const hit = read.get(url); return hit && Date.now() - hit.at < FRESH_FOR ? hit.media : null; };

function ModeButtons({ mode, blocked, onChange }: { mode: Mode | null; blocked: Capabilities["blocked"]; onChange: (mode: Mode) => void }) {
  const reasons = [...new Set(MODES.map((m) => blocked[m.value]).filter(Boolean))];
  return (
    <div>
      <div role="group" aria-label="Save as" className="grid grid-cols-3 gap-2 sm:gap-3">
        {MODES.map(({ value, label }) => {
          const Icon = MODE_ICONS[value];
          const on = mode === value;
          return (
            <button key={value} type="button" aria-pressed={on} disabled={Boolean(blocked[value])} title={blocked[value] ?? undefined} onClick={() => onChange(value)}
              className={`flex h-12 items-center justify-center gap-2 rounded-[10px] border text-[15px] font-medium transition-none disabled:opacity-40 sm:h-11 ${on
                ? "border-accent bg-accent text-night" : "border-line bg-field text-ink enabled:hover:border-line-strong enabled:active:bg-line"}`}>
              <Icon size={18} strokeWidth={on ? 2 : 1.75} aria-hidden className={on ? "" : "text-muted"} />{label}
            </button>
          );
        })}
      </div>
      {reasons.length > 0 && <p className="pt-2 text-[13px] text-muted">{reasons.join(" ")}</p>}
    </div>
  );
}

/** Loads what reads files while the reader is still looking for one. */
const warmUp = () => void engine.ready?.().catch(() => undefined);

/** Pages about trimming, compressing or frames show their setting at once. */
const opensOptions = (preset: Partial<Draft>) => preset.preciseTrim !== undefined || (preset.compression ?? "off") !== "off" || preset.width !== undefined;

/** preset starts the form in one place, for the pages about a single task. It is never remembered. */
export function Composer({ onQueued, preset, accept = MEDIA, watch = false }: {
  onQueued: () => void; preset?: Partial<Draft>; accept?: string; /** Show the media itself above the trim handles from the start. */ watch?: boolean;
}) {
  const { add } = useQueueActions();
  const [text, setText] = useState("");
  const [source, setSource] = useState<Source>({ state: "empty" });
  const [draft, setDraft] = useState<Draft>(DEFAULT_DRAFT);
  const [open, setOpen] = useState(false);
  // Download was pressed before the link had been read. It starts as soon as that is done.
  const [armed, setArmed] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [dragging, setDragging] = useState(false);
  // On a phone nothing can be dropped, and the text about it would not fit into the field.
  const mouse = useSyncExternalStore(() => () => undefined, () => matchMedia("(hover: hover)").matches, () => false);
  const [attempt, setAttempt] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const work = useRef<AbortController | null>(null);
  // What the reader normally uses, while the current media needs something else.
  const usual = useRef<Draft | null>(null);
  const pasted = useRef(false);
  // A link that another page handed over. Nothing is requested until the reader agrees, because any page could do that.
  const [held, setHeld] = useState(false);
  const restored = useRef<string | null>(null);

  const { links, rest } = useMemo(() => parseLinks(text), [text]);
  const batch = links.length > 1;
  const single = links.length === 1 ? links[0] : null;
  const closed = useMemo(() => links.filter(needsApp), [links]);
  // What this page can make, for links it has not read yet. H.264 always works.
  const [able, setAble] = useState<Codec[] | null>(engine.ready ? ["h264"] : null);
  const media = source.state === "ready" ? source.media : null;

  // Saved options are read after hydration, because the exported page cannot know them.
  useEffect(() => {
    if (preset) return setDraft({ ...DEFAULT_DRAFT, ...preset });
    setDraft(loadDraft());
    const link = readHandoff();
    if (link && engine.links) { setHeld(true); setText(link); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- a page never changes its preset

  const caps = useMemo(() => capabilitiesOf(media, picked, batch, able), [media, picked, batch, able]);
  // Always derived, so a choice that stopped being possible can neither be shown nor sent.
  const active = useMemo(() => fit(draft, caps), [draft, caps]);

  const change = (next: Draft) => {
    setSubmitError(null);
    if (active.mode !== draft.mode && !usual.current) usual.current = draft;
    setDraft(next);
    if (!usual.current && !preset) saveDraft(next);
  };
  const set = (changes: Partial<Draft>) => change({ ...active, ...changes });

  /** Forget what belonged to the previous media and go back to what the reader normally uses. */
  const resetDraft = useCallback(() => {
    const back = usual.current;
    usual.current = null;
    setDraft((current) => forgetMedia(back ?? current));
  }, []);

  const receive = useCallback((result: Media) => {
    if (preset && opensOptions(preset)) setOpen(true);
    const everything = new Set(result.entries?.keys());
    setSource({ state: "ready", media: result });
    setPicked(everything);
    setDraft((current) => {
      const next = startFor(current, capabilitiesOf(result, everything, false));
      if ((next.mode !== current.mode || next.format !== current.format) && !usual.current) usual.current = current;
      return next;
    });
    // On a phone the keyboard would cover the choices that just appeared.
    if (window.matchMedia("(pointer: coarse)").matches) field.current?.blur();
  }, [preset]);

  const linked = links.length > closed.length;
  useEffect(() => { if (linked) void engine.ready?.().then(setAble, () => undefined); }, [linked]);

  useEffect(() => {
    if (!single || !engine.links || held || needsApp(single)) return;
    if (restored.current === single) { restored.current = null; return; }
    const seen = known(single);
    if (seen) return receive(seen);
    const controller = new AbortController();
    work.current?.abort();
    work.current = controller;
    const timer = setTimeout(() => {
      setSource({ state: "loading", label: "Reading link" });
      engine.probe(single, controller.signal).then((result) => { read.set(single, { media: result, at: Date.now() }); receive(result); }, (error) => {
        if (!isAbort(error)) setSource({ state: "error", message: messageOf(error), app: error instanceof ApiError && error.code === "app", retry: () => { pasted.current = true; setAttempt((n) => n + 1); } });
      });
    }, pasted.current ? 0 : 350); // only typing needs a pause to finish
    pasted.current = false;
    return () => { clearTimeout(timer); controller.abort(); };
  }, [single, attempt, receive, held]);

  const type = useCallback((value: string, whole = false) => {
    if (whole) pasted.current = true;
    setText(value);
    setSubmitError(null);
    setArmed(false);
    setHeld(false);
    setSource({ state: "empty" });
    setAttempt((n) => n + 1); // the link may be the same as before, and its preview is wanted again
    resetDraft();
  }, [resetDraft]);

  const clear = useCallback(() => {
    work.current?.abort();
    type("");
    field.current?.focus();
  }, [type]);

  const upload = useCallback(async (files: File[]) => {
    work.current?.abort();
    const controller = new AbortController();
    work.current = controller;
    type("");
    const added: Media[] = [];
    const failed: string[] = [];
    for (const [i, file] of files.entries()) {
      const place = files.length > 1 ? ` (${i + 1} of ${files.length})` : "";
      setSource({ state: "loading", label: `Adding ${file.name}${place}`, percent: 0 });
      try {
        added.push(await engine.upload(file, (percent) => !controller.signal.aborted && setSource({
          state: "loading", label: `${percent < 100 ? "Adding" : "Reading"} ${file.name}${place}`, percent: percent < 100 ? percent : undefined,
        }), controller.signal));
      } catch (error) {
        if (isAbort(error)) return;
        failed.push(files.length > 1 ? `${file.name}: ${messageOf(error)}` : messageOf(error));
      }
    }
    if (!added.length) setSource({ state: "error", message: failed.slice(0, 3).join(" ") });
    else if (added.length === 1) receive({ ...added[0], note: failed.join(" ") || null });
    else receive({
      ...added[0], upload_id: undefined, kind: "post", title: `${added.length} files`, uploader: null, site: "Local files", duration: null, subtitles: [],
      qualities: [], audio: added.find((m) => m.audio)?.audio ?? null, note: failed.join(" ") || null,
      entries: added.map((m): Entry => ({
        title: m.title, duration: m.duration, url: null, item: null, kind: m.kind as ItemKind, thumbnail: m.thumbnail, upload_id: m.upload_id, probe_id: m.probe_id,
      })),
    });
  }, [receive, type]);

  // Sharing a link with the app is a request to read it.
  useEffect(() => {
    if (!APP) return;
    const take = () => { const link = native()?.shared(); if (link) type(link, true); };
    take();
    window.addEventListener(SHARED, take);
    return () => window.removeEventListener(SHARED, take);
  }, [type]);

  const paste = async () => {
    field.current?.focus();
    try {
      const clip = native()?.paste() ?? await navigator.clipboard.readText();
      if (clip.trim()) type(clip.trim(), true);
      else setSubmitError("The clipboard has no text.");
    } catch {
      setSubmitError(`The browser blocked clipboard access. ${matchMedia("(hover: hover)").matches ? "Press Ctrl+V" : "Hold a finger on the field"} instead.`);
    }
  };

  const choose = () => {
    if (greysOut(accept)) filePicker.current?.removeAttribute("accept");
    if (!hasPicker()) { filePicker.current?.click(); return; }
    void pickFiles(accept).then((files) => { if (!files) filePicker.current?.click(); else if (files.length) void upload(files); });
  };

  // Paste and drop work anywhere on the page, not only inside the field.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest("input, textarea, select")) return;
      const files = [...(event.clipboardData?.files ?? [])];
      const clip = event.clipboardData?.getData("text").trim();
      if (files.length) void upload(files);
      else if (clip) { type(clip, true); field.current?.focus(); }
    };
    let depth = 0;
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files");
    const enter = (event: DragEvent) => { if (hasFiles(event)) { if (!depth) warmUp(); depth += 1; setDragging(true); } };
    const leave = (event: DragEvent) => { if (hasFiles(event) && --depth <= 0) { depth = 0; setDragging(false); } };
    const over = (event: DragEvent) => { if (hasFiles(event)) event.preventDefault(); };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length) void upload(files);
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [type, upload]);

  // What was typed or chosen before the page was ready to notice it.
  useEffect(() => {
    if (filePicker.current?.files?.length) void upload([...filePicker.current.files]);
    else if (field.current?.value) type(field.current.value, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Ready to type on a computer. On a phone this would open the keyboard over the page.
  useEffect(() => { if (window.matchMedia("(pointer: fine)").matches) field.current?.focus(); }, []);

  // Grow the field with its content, up to a few lines.
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 136)}px`;
  }, [text]);

  const mixed = caps.kind === "mixed" || caps.kind === "many";
  // Several items can each get what suits them. Everything else is saved exactly as shown.
  const automatic = mixed && active.auto;
  const chosen = (media?.entries ?? []).filter((entry, i) => picked.has(i) && (automatic || caps.kind !== "mixed" || FROM[active.mode].includes(entry.kind ?? "image")));
  const { imported } = caps;
  const items: JobItem[] =
    media?.kind === "playlist" ? chosen.map(({ url, item, title }) => ({ url: url!, item, title: title.slice(0, 500) }))
    : media?.kind === "post" && imported ? chosen.map(({ upload_id, probe_id, title }) => ({ upload_id, probe_id, title: title.slice(0, 500) }))
    : media?.kind === "post" ? (chosen.length ? [{ url: media.url!, probe_id: media.probe_id, picks: chosen.map((entry) => entry.pick!), title: media.title.slice(0, 500) }] : [])
    : media ? [{ ...(media.upload_id ? { upload_id: media.upload_id } : { url: media.url! }), probe_id: media.probe_id, title: media.title.slice(0, 500) }]
    : links.filter((link) => !closed.includes(link)).map((url) => ({ url }));
  const typedNonsense = text.trim() !== "" && links.length === 0;
  const problem = items.length && !automatic ? draftProblem(active, caps) : null;
  const reading = !batch && !media && single !== null;
  // Links pasted where nothing can read them, or not yet allowed to be read.
  const app = links.length > 0 && !media && (!engine.links || closed.length === links.length || (single !== null && source.state === "error" && source.app === true));
  const waiting = app || (links.length > 0 && !media && held);

  const submit = async (options: JobOptions) => {
    const before = { text, source, draft, picked, usual: usual.current };
    work.current?.abort();
    const sent = add(items, options);
    // The row is already in the queue, so the form is free for the next link. What this page cannot read stays, with the way to the app.
    const left = media ? "" : closed.join("\n");
    setText(left);
    setSource({ state: "empty" });
    setSubmitError(null);
    setOpen(false);
    resetDraft();
    onQueued();
    try {
      await sent;
    } catch (error) {
      setSubmitError(messageOf(error));
      if ((field.current?.value ?? "") !== left) return; // something new is there by now
      restored.current = single;
      usual.current = before.usual;
      setText(before.text);
      setSource(before.source);
      setDraft(before.draft);
      setPicked(before.picked);
    }
  };

  const start = () => {
    if (waiting) return app ? undefined : setHeld(false);
    if (!items.length) {
      setSubmitError(typedNonsense ? "That does not look like a link." : media?.entries ? "Select at least one item." : engine.links ? "Paste a link first." : "Choose a file first.");
      if (!media) field.current?.focus();
    } else if (problem) {
      setSubmitError(problem);
      setOpen(true);
    } else if (reading) {
      if (source.state !== "error") setArmed(true);
    } else {
      void submit(automatic ? AUTO : toOptions(active, caps));
    }
  };

  useEffect(() => {
    if (!armed || (source.state !== "ready" && source.state !== "error")) return;
    setArmed(false);
    // A playlist is shown first, because nobody expects one link to start fifty downloads.
    if (source.state === "ready" && source.media.kind !== "playlist") start();
  });

  const qualities = qualitiesFor(active.mode, active.format, caps);
  const count = media?.kind === "post" ? chosen.length : items.length;
  const showChoices = !waiting && (batch || source.state === "ready" || (single !== null && source.state !== "error")) && (!media?.entries || picked.size > 0);
  const noun = MODES.find((m) => m.value === active.mode)!.noun;
  const action = armed ? "Reading link"
    : automatic ? `${imported ? "Convert" : "Download"}${count > 1 ? ` ${count} items` : ""}`
    : imported ? `Convert ${count > 1 ? `${count} files` : `to ${active.format === "original" ? noun : active.format.toUpperCase()}`}`
    : `Download ${count > 1 ? `${count} ${active.mode === "audio" ? "audio files" : `${noun}s`}` : noun}`;
  const summary = open || automatic ? [] : changedSettings(active, caps);
  const canPickSource = active.mode === "image" && caps.thumbnail && caps.frame && !["image", "mixed", "audio"].includes(caps.kind);

  return (
    <section aria-label="New download" className="mx-auto w-full max-w-[760px]">
      <form onSubmit={(e) => { e.preventDefault(); start(); }}
        className={`rounded-2xl border bg-surface p-3 transition-colors duration-100 sm:p-4 ${dragging ? "border-accent" : "border-line"}`}>
        <div className="flex items-start gap-2 rounded-xl border border-line bg-field p-2 focus-within:border-muted">
          {WEB ? <FileUp {...ICON} size={20} className="mt-2.5 ml-2 shrink-0 text-muted" /> : <Link2 {...ICON} size={20} className="mt-2.5 ml-2 shrink-0 text-muted" />}
          <textarea ref={field} rows={1} value={text} onChange={(e) => type(e.target.value)} onPaste={() => { pasted.current = true; }}
            inputMode="url" enterKeyHint="go"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); start(); } }}
            aria-label="Links to download, one per line" placeholder={dragging ? "Drop files to convert them" : WEB && mouse ? "Drop files or paste a link" : "Paste a link"} spellCheck={false} autoComplete="off" autoCapitalize="off"
            className="field-sizing-content min-h-10 min-w-0 flex-1 resize-none bg-transparent py-2 text-base leading-6 break-all outline-none placeholder:text-muted" />
          {WEB && !text && !media && (
            <button type="button" onClick={() => { warmUp(); choose(); }} className="h-10 shrink-0 rounded-lg bg-accent px-4 text-sm font-semibold text-night hover:bg-accent-hover active:bg-accent-hover max-sm:-my-0.5 max-sm:h-11">
              Choose files
            </button>
          )}
          {!WEB && !text && (
            <button type="button" onClick={paste} className="flex h-10 shrink-0 items-center gap-2 rounded-lg px-3 text-sm text-muted hover:bg-line max-sm:-my-0.5 max-sm:h-11 hover:text-ink">
              <ClipboardPaste {...ICON} />Paste
            </button>
          )}
        </div>

        <div aria-live="polite" className={batch || waiting || source.state !== "empty" ? "pt-4" : ""}>
          {waiting ? <LinkHandoff links={links} site={closed.length ? needsApp(closed[0]) : null} reason={source.state === "error" ? source.message : null} onRead={app ? undefined : () => setHeld(false)} />
            : batch ? <BatchPreview links={links} closed={needsApp} onRemove={(link) => type(links.filter((l) => l !== link).join("\n"))} />
            : source.state === "loading" ? <PreviewSkeleton label={source.label} percent={source.percent} />
            : source.state === "error" ? <PreviewError message={source.message} onRetry={source.retry} />
            : media?.kind === "playlist" ? <PlaylistPreview media={media} selected={picked} onSelect={setPicked} />
            : media?.kind === "post" ? <PostPreview media={media} selected={picked} onSelect={setPicked} onClear={clear} />
            : media ? <MediaPreview media={media} onClear={clear} /> : null}
        </div>
        {batch && !waiting && rest.length > 0 && <p className="pt-2 text-[13px] text-muted">Ignored text that is not a link: {rest.slice(0, 3).join(", ").slice(0, 80)}</p>}

        {showChoices && (
          <div className="animate-enter space-y-3 pt-4">
            <ModeButtons mode={automatic ? null : active.mode} blocked={caps.blocked} onChange={(mode) => (automatic || mode !== active.mode) && change(withMode(active, mode, caps))} />
            {mixed && (
              <Checkbox checked={active.auto} onChange={(auto) => set({ auto })}>
                {caps.kind === "mixed" ? "Save every item as it is" : "Choose the best type for each item"}
              </Checkbox>
            )}
            {active.mode === "image" && !automatic && (canPickSource || (caps.frame && active.source === "frame" && caps.kind !== "image" && caps.kind !== "mixed")) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                {active.source === "frame" && media?.local?.play && <FramePicker src={media.local.play} onChange={(frameAt) => set({ frameAt })} />}
                {canPickSource && <Segmented label="Picture" value={active.source} onChange={(source) => set({ source })}
                  options={[{ value: "thumbnail", label: "Thumbnail" }, { value: "frame", label: "Video frame" }]} />}
                {active.source === "frame" && (
                  <label className="flex items-center gap-2 text-sm text-muted">Frame at<TimeField label="Frame time" value={active.frameAt} placeholder="0:00" onChange={(frameAt) => set({ frameAt })} /></label>
                )}
                {active.source === "frame" && active.format === "original" && <span className="text-[13px] text-muted">Saved as PNG, without loss.</span>}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
              {!automatic && <>
                <Select label="Format" className="min-w-0 sm:w-40" value={active.format} onChange={(format) => change(withFormat(active, format, caps))} options={formatsFor(active.mode, caps)} />
                <Select label="Quality" className="min-w-0 sm:w-48" value={active.quality} onChange={(quality) => set({ quality })} options={qualities} />
                {active.quality === CUSTOM && (
                  <label className="col-span-2 flex items-center gap-2 text-sm text-muted">
                    <input type="text" inputMode="numeric" maxLength={3} aria-label="Quality in percent" value={active.customQuality} onChange={(e) => set({ customQuality: e.target.value.replace(/\D/g, "") })} className="control w-16 px-3" />%
                  </label>
                )}
              </>}
              <button type="submit" aria-busy={armed}
                className="col-span-2 flex h-12 items-center justify-center gap-2 rounded-[10px] bg-accent px-5 text-[15px] font-semibold whitespace-nowrap text-night hover:bg-accent-hover active:bg-accent-hover sm:ml-auto sm:h-10">
                {armed ? <LoaderCircle {...ICON} className="animate-spin" /> : imported ? <ArrowRight {...ICON} strokeWidth={2.25} /> : <ArrowDown {...ICON} strokeWidth={2.25} />}
                {action}
              </button>
            </div>
            {count > 1 && media?.kind === "post" && !imported && <p className="text-[13px] text-muted">Arrives as one ZIP. Each file can also be saved on its own.</p>}
          </div>
        )}

        {submitError && <p role="alert" className="animate-enter pt-3 text-sm text-error">{submitError}</p>}

        {showChoices && !automatic && items.length > 0 && (
          <>
            <button type="button" aria-expanded={open} aria-controls="options" onClick={() => setOpen(!open)}
              className="mt-2 -mb-1 flex h-11 w-full items-center gap-2 rounded-lg px-1 text-sm text-muted hover:text-ink">
              <ChevronDown {...ICON} className={`transition-transform duration-120 ${open ? "rotate-180" : ""}`} />
              {open ? "Fewer options" : "More options"}
              <span className="ml-auto truncate pl-4 text-[13px]">{summary.join(", ")}</span>
            </button>
            {open && (
              <div id="options" className="mt-2 animate-enter">
                <OptionsSheet watch={watch} draft={active} caps={caps} set={set} media={media?.entries ? null : media}
                  onSubtitlesOnly={() => void submit({ mode: "subtitles", container: active.subtitleFormat, subtitle_format: active.subtitleFormat, subtitles: active.subtitles })} />
              </div>
            )}
          </>
        )}
      </form>

      {WEB ? (
        <p className="pt-4 text-center text-sm text-muted">Your files stay on this device. Links are fetched straight from their site.</p>
      ) : <p className="pt-4 text-center text-sm text-muted">
        Or{" "}
        <button type="button" onClick={choose} className="-my-3 rounded py-3 text-ink underline decoration-line-strong underline-offset-4 hover:decoration-accent">
          choose files
        </button>{" "}
        from your {APP ? "phone" : "computer"} to convert, compress or trim.
      </p>}
      <input ref={filePicker} type="file" hidden multiple accept={accept} aria-label="File to convert"
        onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; if (files.length) void upload(files); }} />
    </section>
  );
}
