import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { Converter, Notes, ToolLinks } from "@/components/tool";
import { RELEASE, REPOSITORY, SERVER } from "@/lib/hosted";
import { AppData, pageMetadata } from "@/lib/seo";
import { SOURCES } from "@/lib/tools";

const DESCRIPTION = "Save video, audio and images from Bluesky, Mastodon, PeerTube, the Internet Archive and Wikimedia Commons in your browser. Open source, no ads, no account.";
export const metadata: Metadata = pageMetadata("Open-Source Media Downloader Without Ads | DROP", DESCRIPTION, "media-downloader");

const LINK = "text-ink underline decoration-line-strong underline-offset-4 hover:decoration-accent";

export default function Downloader() {
  return (
    <div className="px-4 pt-14 sm:px-8 sm:pt-20">
      <div className="pb-9 text-center sm:pb-12">
        <h1 className="mx-auto max-w-[860px] font-display text-[clamp(2.4rem,6.5vw,4.25rem)] leading-none font-medium tracking-[-0.055em]">Open-source media downloader</h1>
        <p className="mx-auto max-w-lg pt-5 text-balance text-muted sm:text-[17px]">Paste a link from an open platform. Your browser fetches the file from there and converts it if you like.</p>
      </div>
      <Converter />
      <Notes title="About links" notes={[
        { question: "What works here?", answer: <>{SOURCES.map((source, i) => <span key={source.slug}>{i > 0 && (i === SOURCES.length - 1 ? " and " : ", ")}<Link prefetch={false} className={LINK} href={`/${source.slug}`}>{source.name}</Link></span>)}. Links that lead straight to a video, sound or picture work if their site lets other pages read it.</> },
        SERVER ? { question: "What about other sites?", answer: "Links that a web page may not read are fetched by DROP's server and handed to you. Many sites refuse servers, YouTube among them, and DROP does not work around that. The page then says why." }
          : { question: "What needs the app?", answer: "YouTube, Instagram, Facebook, TikTok, Pinterest, X and most other sites. They do not let a web page read their media, and this website does not work around that." },
        { question: "What can the app save?", answer: <>Media that is public without signing in, from the sites in the <a className={LINK} href={`${REPOSITORY}/blob/main/docs/PLATFORMS.md`}>tested list</a>. Sites change often, so any of them can stop working until an update. Nothing behind copy protection, a login, a paywall or a bot check.</> },
        { question: "How do I start the app?", answer: "Unpack the ZIP and double-click start.bat. The first start fetches FFmpeg and Node.js, about 155 MB. Windows may warn you, because the files are not signed. The release page lists a checksum to compare." },
        { question: "Mac, Linux or phone?", answer: <>This website works on all of them. The app runs on Windows, and on Linux <a className={LINK} href={`${REPOSITORY}#readme`}>with Docker</a>. Nobody has tested it on a Mac yet.</> },
        { question: "What may I download?", answer: "What is yours, what its license allows, or what you have permission for." },
      ]} />
      <div className="pt-10 text-center">
        <a href={RELEASE} className="control inline-flex h-12! items-center gap-2 px-5 text-[15px]!">Get DROP for Windows<ArrowRight size={16} strokeWidth={2} aria-hidden /></a>
      </div>
      <ToolLinks />
      <AppData name="DROP media downloader" description={DESCRIPTION} slug="media-downloader" windows />
    </div>
  );
}
