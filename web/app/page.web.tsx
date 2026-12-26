import type { Metadata } from "next";
import Link from "next/link";
import { Converter, Notes, ToolLinks } from "@/components/tool";
import { SERVER } from "@/lib/hosted";
import { AppData, pageMetadata, VERIFICATION } from "@/lib/seo";

const DESCRIPTION = "Convert, compress and trim video, audio and images on your own device. Works offline, with no upload, no ads and no account. Free and open source.";
export const metadata: Metadata = { ...pageMetadata("DROP: Free Offline Media Converter, Open Source", DESCRIPTION), verification: VERIFICATION };

export default function Home() {
  return (
    <div className="px-4 pt-16 sm:px-8 sm:pt-24">
      <div className="pb-10 text-center sm:pb-14">
        <h1 className="font-display text-[clamp(2.6rem,8.4vw,5.75rem)] leading-[0.96] font-medium tracking-[-0.06em]">
          <span className="block text-muted">Less clicking. </span>
          <span className="block">More converting.</span>
        </h1>
        <p className="mx-auto max-w-md pt-6 text-balance text-muted sm:text-[17px]">
          A free media converter that works on your own device. For video, audio and images.
        </p>
      </div>
      <Converter />
      <ToolLinks />
      <Notes title="About DROP" notes={[
        { question: "Where do my files go?", answer: SERVER ? "Nowhere. Your browser does the work, and files from your device are never sent to a server." : "Nowhere. Your browser does the work, so there is no server that could see or keep them." },
        { question: "Which links work?", answer: <>Public posts and files from Bluesky, Mastodon, PeerTube, the Internet Archive and Wikimedia Commons, and direct links to media. <Link className="py-3 text-ink underline decoration-line-strong underline-offset-4 hover:decoration-accent" href="/media-downloader">More about links</Link></> },
        { question: "Does it work offline?", answer: "Your own files, yes, once the page has been open for a few moments. A few old formats need an extra converter that has to be loaded once while you are online." },
        { question: "What does it cost?", answer: "Nothing. There are no ads, accounts, watermarks or paid versions, and anyone can read the source code." },
      ]} />
      <AppData name="DROP" description={DESCRIPTION} />
    </div>
  );
}
