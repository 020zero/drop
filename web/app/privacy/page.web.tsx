import type { Metadata } from "next";
import { Notes } from "@/components/tool";
import { REPOSITORY } from "@/lib/hosted";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata("Privacy | DROP", "What the DROP website sends, to whom, and what it keeps: your files stay on your device, and links are fetched from their own site.", "privacy");

const LINK = "text-ink underline decoration-line-strong underline-offset-4 hover:decoration-accent";

export default function Privacy() {
  return (
    <div className="px-4 pt-14 sm:px-8 sm:pt-20">
      <div className="text-center">
        <h1 className="font-display text-[clamp(2.4rem,6.5vw,4.25rem)] leading-none font-medium tracking-[-0.055em]">Privacy</h1>
        <p className="mx-auto max-w-lg pt-5 text-balance text-muted sm:text-[17px]">DROP has no server of its own, no accounts, no cookies, no ads and no statistics.</p>
      </div>
      <Notes title="Privacy" notes={[
        { question: "Files from your device", answer: "They are read and converted by your browser and never sent anywhere. Not to DROP, and not to anyone else." },
        { question: "Links you paste", answer: "Your browser fetches the media straight from the site in the link, and from the servers where that site keeps it. Those servers see your IP address, the time, which browser you use, that the request comes from this website, and what you ask for, as they would if you opened the page yourself. DROP sends no cookies or sign-ins along." },
        { question: "Who that can be", answer: <>For Bluesky: bsky.app, plc.directory and the server that holds the account. For Mastodon and PeerTube: the server in the link and its storage. For the others: archive.org and wikimedia.org. For a direct link: the site it names. Each has its own privacy policy.</> },
        { question: "Links that need the app", answer: "A link to YouTube, Instagram, Facebook, TikTok, Pinterest and other sites on DROP's list is recognised by its address alone. Nothing is sent to them." },
        { question: "Links that lead elsewhere", answer: "A site can forward your browser to another one, and that one sees the same. DROP refuses a file from an address that is not public, but a browser only tells it where it ended up afterwards." },
        { question: "What stays in your browser", answer: "Your last format settings, the page itself for use without internet, and finished files. After you close the tab the files can no longer be opened from here, and the next visit deletes what is left of them. Clearing the data of this website removes everything at once." },
        { question: "Who hands out this page", answer: <>GitHub Pages. GitHub sees your IP address when the page loads and <a className={LINK} href="https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages">stores it for security purposes</a>. DROP cannot see those records.</> },
        { question: "Can I check this?", answer: <>Yes. The <a className={LINK} href={REPOSITORY}>source code</a> is public, and the network view of your browser shows every request.</> },
      ]} />
    </div>
  );
}
