import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";
import { Notes, ToolLinks } from "@/components/tool";
import { RELEASE, REPOSITORY } from "@/lib/hosted";
import { pageMetadata } from "@/lib/seo";

const DESCRIPTION = "DROP for Windows and Docker saves video, audio and images from links to your own computer. Free, open source, no ads. See what it can and cannot do.";
export const metadata: Metadata = pageMetadata("Open-Source Media Downloader for Windows and Docker | DROP", DESCRIPTION, "media-downloader");

const LINK = "text-ink underline decoration-line-strong underline-offset-4 hover:decoration-accent";

export default function Downloader() {
  return (
    <div className="px-4 pt-14 sm:px-8 sm:pt-20">
      <div className="text-center">
        <h1 className="mx-auto max-w-[860px] font-display text-[clamp(2.4rem,6.5vw,4.25rem)] leading-none font-medium tracking-[-0.055em]">Open-source media downloader</h1>
        <p className="mx-auto max-w-lg pt-5 text-balance text-muted sm:text-[17px]">
          This website cannot download from links, because browsers do not let one site read media from another. DROP on your own computer can.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-8">
          <a href={RELEASE} className="flex h-12 items-center gap-2 rounded-[10px] bg-accent px-5 text-[15px] font-semibold text-night hover:bg-accent-hover max-sm:w-full max-sm:justify-center">
            Get DROP for Windows<ArrowRight size={16} strokeWidth={2.25} aria-hidden />
          </a>
          <a href={`${REPOSITORY}#readme`} className="control flex h-12! items-center px-5 text-[15px]! max-sm:w-full max-sm:justify-center">Run it with Docker</a>
        </div>
      </div>
      <Notes title="About DROP for your computer" notes={[
        { question: "What can it save?", answer: <>Video, audio and images that are public without signing in, from the sites in the <a className={LINK} href={`${REPOSITORY}/blob/main/docs/PLATFORMS.md`}>tested list</a>. Sites change often, so any of them can stop working until an update.</> },
        { question: "What does it refuse?", answer: "Anything behind copy protection, a login, a paywall or a bot check. Only save media that you own or have permission to use." },
        { question: "How do I start it?", answer: "Unpack the ZIP and double-click start.bat. The first start fetches FFmpeg and Node.js, about 155 MB. Then DROP opens in your browser and works only for you." },
        { question: "Why does Windows warn me?", answer: "The files are not signed, because a certificate costs money. The release page lists a checksum to compare, and the source code is public." },
        { question: "Mac, Linux or phone?", answer: "On Linux DROP runs with Docker. That should work on a Mac too, but nobody has tested it yet. There is no phone app. The converters on this website work on phones." },
      ]} />
      <ToolLinks />
    </div>
  );
}
