import Link from "next/link";
import { siBluesky, siFacebook, siInstagram, siPinterest, siSoundcloud, siThreads, siTumblr, siTwitch, siX, siYoutube } from "simple-icons";

const ICONS = [siYoutube, siInstagram, siThreads, siX, siFacebook, siPinterest, siTumblr, siBluesky, siSoundcloud, siTwitch];

export function SiteIcons() {
  return (
    <div className="flex flex-col items-center gap-6 pt-20">
      <ul className="flex flex-wrap items-center justify-center gap-x-8 gap-y-6 sm:gap-x-10" aria-label="Works with">
        {ICONS.map((icon) => (
          <li key={icon.slug} title={icon.title} className="text-muted">
            <svg viewBox="0 0 24 24" className="size-[22px] fill-current" role="img" aria-label={icon.title}><path d={icon.path} /></svg>
          </li>
        ))}
      </ul>
      <Link href="/sites" className="rounded text-sm text-muted underline decoration-line-strong underline-offset-4 hover:text-ink">See what works and what does not</Link>
    </div>
  );
}
